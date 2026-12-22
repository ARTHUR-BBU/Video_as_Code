/**
 * Video-as-Code Studio - M4 Daemon Pre-Flight Export Gate & Render Pipeline
 * Standard: ISO/IEC/IEEE 29148:2018 | PRD v2.1.0 §5.1.2, §8.5 & §8.6 (TC-HUD-03)
 *
 * Reuses real M3 evaluators:
 *  - HB17 (Text-Layer Spring Overshoot): evaluateHB17SpringOvershoot
 *  - HB12 (Visual Fullness / Bento Occupancy): evaluateHB12FrameFullness / evaluateHB12WindowFullness
 *  - HB18 (30-Frame Static Dead-Hold): evaluateHB18StaticHold
 *  - HUD Snapshot Aggregator: buildMotionGateHudSnapshot
 *  - HB19 (Earshot Global Sidechain Pumping): renderEarshotMix / measureGlobalSidechainPumping
 */

import {
  EXIT_CODE_OK,
  EXIT_CODE_HB17_SPRING_OVERSHOOT,
  EXIT_CODE_HB18_LIVING_HOLD_VIOLATION,
  EXIT_CODE_HB18_SYMBOL,
  evaluateHB17SpringOvershoot,
  evaluateHB12FrameFullness,
  evaluateHB12WindowFullness,
  evaluateHB18StaticHold,
  simulateSpringTrajectory,
  buildMotionGateHudSnapshot,
  type HB17EvaluationInput,
  type HB17EvaluationResult,
  type HB12EvaluationOptions,
  type HB12FrameFullnessResult,
  type HB12WindowFullnessResult,
  type HB18Options,
  type HB18EvaluationResult,
  type MotionGateHudSnapshot,
  type SpringPhysicsConfig,
  type SpringTrajectorySimulationOptions
} from '../src/hud/motionGateTelemetry.js';
import {
  renderEarshotMix,
  measureGlobalSidechainPumping,
  type EarshotAudioCue,
  type EarshotMixConfig,
  type GlobalPumpingAnalysis
} from '../src/audio/earshotMixer.js';

export const EXIT_CODE_HB17_OVERSHOOT_SYMBOL = 'EXIT_CODE_HB17_OVERSHOOT_VIOLATION' as const;
export const EXIT_CODE_HB19_PUMPING_VIOLATION = 19;
export const EXIT_CODE_HB19_PUMPING_SYMBOL = 'EXIT_CODE_HB19_PUMPING_VIOLATION' as const;

export type PreflightExitCodeSymbol =
  | 'OK'
  | typeof EXIT_CODE_HB18_SYMBOL
  | typeof EXIT_CODE_HB17_OVERSHOOT_SYMBOL
  | typeof EXIT_CODE_HB19_PUMPING_SYMBOL;

export type PreflightRuleId = 'HB12' | 'HB17' | 'HB18' | 'HB19';

export interface PreflightIssue {
  ruleId: PreflightRuleId;
  severity: 'BLOCKER' | 'WARNING';
  exitCode: PreflightExitCodeSymbol | 'WARNING_HB12_VISUAL_FULLNESS';
  numericExitCode: number;
  message: string;
  details?: Record<string, unknown>;
}

export type SerializedRgbaFrameData = Uint8ClampedArray | readonly number[] | string;
export type SerializedPcmBuffer = Float32Array | readonly number[];

export interface PreflightFrameSample {
  frameIndex: number;
  rgba: SerializedRgbaFrameData;
}

export interface HB17PreflightLayerInput {
  layerId: string;
  layerType?: 'text' | 'shape' | 'camera';
  positionsPx?: readonly number[];
  targetPx?: number;
  overshootThresholdPx?: number;
  springConfig?: SpringPhysicsConfig;
  springSimulation?: SpringTrajectorySimulationOptions;
}

export interface HB12PreflightInput {
  width?: number;
  height?: number;
  rgba?: SerializedRgbaFrameData;
  frames?: ReadonlyArray<PreflightFrameSample>;
  options?: HB12EvaluationOptions;
}

export interface HB18PreflightInput {
  width?: number;
  height?: number;
  frames: ReadonlyArray<PreflightFrameSample>;
  options?: HB18Options;
}

export interface HB19PreflightInput {
  /** Mode A: Evaluate pre-rendered signal vs baseline PCM buffers directly. */
  signal?: SerializedPcmBuffer;
  baseline?: SerializedPcmBuffer;
  sampleRate?: number;
  excludedWindowsSec?: Array<{ startSec: number; endSec: number }>;
  pumpingThresholdDb?: number;
  expectedGainOffsetDb?: number;
  transientWindowMs?: number;
  /** Mode B: Render Earshot cues through renderEarshotMix and verify zero global pumping. */
  cues?: EarshotAudioCue[];
  mixConfig?: EarshotMixConfig;
  externalBed?: SerializedPcmBuffer;
}

export interface RenderPreflightInput {
  projectId?: string;
  evaluatedAtFrame?: number;
  fps?: number;
  width?: number;
  height?: number;
  /** Convenience shorthand for HB18 RGBA frames when hb18.frames is not separately specified. */
  frames?: ReadonlyArray<PreflightFrameSample>;
  hb17?: HB17PreflightLayerInput | ReadonlyArray<HB17PreflightLayerInput>;
  hb12?: HB12PreflightInput;
  hb18?: HB18PreflightInput;
  hb19?: HB19PreflightInput;
}

export interface RenderPreflightResult {
  ok: boolean;
  blocked: boolean;
  exitCode: PreflightExitCodeSymbol;
  numericExitCode: number;
  violations: PreflightIssue[];
  warnings: PreflightIssue[];
  hudSnapshot: MotionGateHudSnapshot;
  hb17Results: HB17EvaluationResult[];
  hb12Result?: HB12FrameFullnessResult | HB12WindowFullnessResult;
  hb18Result?: HB18EvaluationResult;
  hb19Result?: GlobalPumpingAnalysis;
  evaluatedAtMs: number;
}

export interface RenderStartInput extends RenderPreflightInput {
  jobId?: string;
  outputPath?: string;
  codec?: string;
}

export interface RenderStartSuccessResult {
  ok: true;
  blocked: false;
  jobId: string;
  status: 'READY_FOR_RENDER';
  preflight: RenderPreflightResult;
}

export interface RenderStartBlockedResult {
  ok: false;
  blocked: true;
  jobId: null;
  status: 'BLOCKED_BY_PREFLIGHT';
  exitCode: PreflightExitCodeSymbol;
  numericExitCode: number;
  violations: PreflightIssue[];
  warnings: PreflightIssue[];
  preflight: RenderPreflightResult;
}

export type RenderStartResult = RenderStartSuccessResult | RenderStartBlockedResult;

export interface RenderPipelineRpcHandlers {
  'render.preflight': (params?: RenderPreflightInput) => RenderPreflightResult;
  'render.start': (params?: RenderStartInput) => RenderStartResult;
}

function toRgbaUint8ClampedArray(data: SerializedRgbaFrameData): Uint8ClampedArray {
  if (data instanceof Uint8ClampedArray) {
    return data;
  }
  if (typeof data === 'string') {
    const buf = Buffer.from(data, 'base64');
    return new Uint8ClampedArray(buf.buffer, buf.byteOffset, buf.byteLength);
  }
  return Uint8ClampedArray.from(data);
}

function toFloat32Array(data: SerializedPcmBuffer): Float32Array {
  if (data instanceof Float32Array) {
    return data;
  }
  return Float32Array.from(data);
}

function evaluateSingleHb17Layer(item: HB17PreflightLayerInput, defaultFps: number): HB17EvaluationResult {
  let positionsPx = item.positionsPx;
  let targetPx = item.targetPx;
  let springConfig = item.springConfig;

  if (!positionsPx && item.springSimulation) {
    const sim = simulateSpringTrajectory({
      ...item.springSimulation,
      fps: item.springSimulation.fps ?? defaultFps
    });
    positionsPx = sim.map((s) => s.positionPx);
    targetPx = targetPx ?? item.springSimulation.toPx;
    springConfig = springConfig ?? item.springSimulation.spring;
  }

  if (!positionsPx || targetPx === undefined) {
    throw new Error(
      `[RENDER-PREFLIGHT] HB17 layer "${item.layerId}" requires either (positionsPx + targetPx) or springSimulation`
    );
  }

  const evalInput: HB17EvaluationInput = {
    layerId: item.layerId,
    layerType: item.layerType,
    positionsPx,
    targetPx,
    overshootThresholdPx: item.overshootThresholdPx,
    springConfig
  };

  return evaluateHB17SpringOvershoot(evalInput);
}

/**
 * Runs deterministic M4 pre-flight export gate across real M3 evaluators:
 *  - HB18 (BLOCKER, exit 18): 30-consecutive-frame static dead-hold violation
 *  - HB17 (BLOCKER, exit 17): Text-layer spring reverse-overshoot violation
 *  - HB19 (BLOCKER, exit 19): Global sidechain pumping / transient dropout violation
 *  - HB12 (WARNING, non-blocking): Visual fullness / Bento occupancy < 70%
 */
export function runRenderPreflight(input: RenderPreflightInput = {}): RenderPreflightResult {
  const defaultFps = input.fps ?? 60;
  const violations: PreflightIssue[] = [];
  const warnings: PreflightIssue[] = [];

  // 1. HB17: Text-layer spring overshoot evaluation
  const hb17Inputs: ReadonlyArray<HB17PreflightLayerInput> = !input.hb17
    ? []
    : Array.isArray(input.hb17)
      ? input.hb17
      : [input.hb17];

  const hb17Results: HB17EvaluationResult[] = hb17Inputs.map((layer) =>
    evaluateSingleHb17Layer(layer, defaultFps)
  );
  const primaryHb17 = hb17Results.find((r) => r.violated) ?? hb17Results[0];

  for (const res of hb17Results) {
    if (res.violated) {
      violations.push({
        ruleId: 'HB17',
        severity: 'BLOCKER',
        exitCode: EXIT_CODE_HB17_OVERSHOOT_SYMBOL,
        numericExitCode: EXIT_CODE_HB17_SPRING_OVERSHOOT,
        message: res.message,
        details: {
          layerId: res.layerId,
          peakOvershootPx: res.peakOvershootPx,
          peakOvershootFrame: res.peakOvershootFrame,
          overshootThresholdPx: res.overshootThresholdPx,
          velocityReversalCount: res.velocityReversalCount,
          recommendedFix: res.recommendedFix
        }
      });
    }
  }

  // 2. HB12: Visual fullness / Bento spatial occupancy (WARNING only — never blocks export)
  let hb12Result: HB12FrameFullnessResult | HB12WindowFullnessResult | undefined;
  if (input.hb12) {
    const w = input.hb12.width ?? input.width;
    const h = input.hb12.height ?? input.height;
    if (w === undefined || h === undefined) {
      throw new Error('[RENDER-PREFLIGHT] HB12 evaluation requires width and height');
    }

    if (input.hb12.frames && input.hb12.frames.length > 0) {
      const normalizedFrames = input.hb12.frames.map((f) => ({
        frameIndex: f.frameIndex,
        rgba: toRgbaUint8ClampedArray(f.rgba)
      }));
      hb12Result = evaluateHB12WindowFullness(normalizedFrames, w, h, input.hb12.options);
    } else if (input.hb12.rgba) {
      hb12Result = evaluateHB12FrameFullness(
        toRgbaUint8ClampedArray(input.hb12.rgba),
        w,
        h,
        input.hb12.options
      );
    }

    if (hb12Result?.violated) {
      warnings.push({
        ruleId: 'HB12',
        severity: 'WARNING',
        exitCode: 'WARNING_HB12_VISUAL_FULLNESS',
        numericExitCode: EXIT_CODE_OK,
        message: hb12Result.message,
        details:
          'occupancyPercent' in hb12Result
            ? {
                frameIndex: hb12Result.frameIndex,
                occupancyPercent: hb12Result.occupancyPercent,
                minFullnessRatio: hb12Result.minFullnessRatio
              }
            : {
                startFrame: hb12Result.startFrame,
                endFrame: hb12Result.endFrame,
                meanOccupancyPercent: hb12Result.meanOccupancyPercent,
                minFullnessRatio: hb12Result.minFullnessRatio
              }
      });
    }
  }

  // 3. HB18: 30-consecutive-frame static dead-hold intercept (TC-HUD-03 BLOCKER)
  let hb18Result: HB18EvaluationResult | undefined;
  const hb18FramesRaw = input.hb18?.frames ?? input.frames;
  if (hb18FramesRaw && hb18FramesRaw.length > 0) {
    const w = input.hb18?.width ?? input.width;
    const h = input.hb18?.height ?? input.height;
    if (w === undefined || h === undefined) {
      throw new Error('[RENDER-PREFLIGHT] HB18 evaluation requires width and height');
    }

    const normalizedFrames = hb18FramesRaw.map((f) => ({
      frameIndex: f.frameIndex,
      rgba: toRgbaUint8ClampedArray(f.rgba)
    }));
    hb18Result = evaluateHB18StaticHold(normalizedFrames, w, h, input.hb18?.options);

    if (hb18Result.violated) {
      violations.push({
        ruleId: 'HB18',
        severity: 'BLOCKER',
        exitCode: EXIT_CODE_HB18_SYMBOL,
        numericExitCode: EXIT_CODE_HB18_LIVING_HOLD_VIOLATION,
        message: hb18Result.remediationGuidance,
        details: {
          maxConsecutiveStaticFrames: hb18Result.maxConsecutiveStaticFrames,
          thresholdStaticFrames: hb18Result.thresholdStaticFrames,
          deadHoldWindows: hb18Result.deadHoldWindows
        }
      });
    }
  }

  // 4. HB19: Earshot global sidechain pumping / transient dropout evaluation (BLOCKER)
  let hb19Result: GlobalPumpingAnalysis | undefined;
  if (input.hb19) {
    const pumpingThresholdDb = input.hb19.pumpingThresholdDb ?? 0.25;

    if (input.hb19.signal && input.hb19.baseline) {
      hb19Result = measureGlobalSidechainPumping(
        toFloat32Array(input.hb19.signal),
        toFloat32Array(input.hb19.baseline),
        input.hb19.sampleRate ?? 48000,
        input.hb19.excludedWindowsSec ?? [],
        pumpingThresholdDb,
        input.hb19.expectedGainOffsetDb ?? 0.0,
        input.hb19.transientWindowMs ?? 5.0
      );
    } else if (input.hb19.cues) {
      const mix = renderEarshotMix(
        input.hb19.cues,
        {
          fps: defaultFps,
          ...input.hb19.mixConfig
        },
        input.hb19.externalBed ? toFloat32Array(input.hb19.externalBed) : undefined
      );
      const excludedWindowsSec = mix.scheduledCues.map((c) => ({
        startSec: Math.max(0, Math.min(c.notchStartSec, c.actualOnsetSec) - 0.05),
        endSec: Math.max(c.releaseEndSec, c.actualOnsetSec + 0.55) + 0.05
      }));
      hb19Result = measureGlobalSidechainPumping(
        mix.masterMix,
        mix.bedBaseline,
        mix.sampleRate,
        excludedWindowsSec,
        pumpingThresholdDb,
        mix.masterCalibrationGainDb,
        input.hb19.transientWindowMs ?? 5.0
      );
    }

    if (hb19Result?.hasGlobalSidechainPumping) {
      violations.push({
        ruleId: 'HB19',
        severity: 'BLOCKER',
        exitCode: EXIT_CODE_HB19_PUMPING_SYMBOL,
        numericExitCode: EXIT_CODE_HB19_PUMPING_VIOLATION,
        message: `HB19 违规：检测到全局侧链抽吸/瞬态跌落（maxAbsDeviationDb=${hb19Result.maxAbsDeviationDb.toFixed(3)} dB）`,
        details: {
          maxAbsDeviationDb: hb19Result.maxAbsDeviationDb,
          rmsDeviationDb: hb19Result.rmsDeviationDb,
          coarseMaxAbsDeviationDb: hb19Result.coarseMaxAbsDeviationDb,
          transientMaxAbsDeviationDb: hb19Result.transientMaxAbsDeviationDb
        }
      });
    }
  }

  // 5. Build unified M3 HUD snapshot
  const evaluatedAtFrame =
    input.evaluatedAtFrame ??
    (hb18FramesRaw && hb18FramesRaw.length > 0
      ? hb18FramesRaw[hb18FramesRaw.length - 1].frameIndex
      : 0);

  const hudSnapshot = buildMotionGateHudSnapshot({
    evaluatedAtFrame,
    hb17: primaryHb17,
    hb12: hb12Result,
    hb18: hb18Result
  });

  // 6. Determine canonical blocking exit code (Priority: HB18 > HB17 > HB19 > OK)
  const blocked = violations.length > 0;
  let exitCode: PreflightExitCodeSymbol = 'OK';
  let numericExitCode = EXIT_CODE_OK;

  if (hb18Result?.violated) {
    exitCode = EXIT_CODE_HB18_SYMBOL;
    numericExitCode = EXIT_CODE_HB18_LIVING_HOLD_VIOLATION;
  } else if (primaryHb17?.violated) {
    exitCode = EXIT_CODE_HB17_OVERSHOOT_SYMBOL;
    numericExitCode = EXIT_CODE_HB17_SPRING_OVERSHOOT;
  } else if (hb19Result?.hasGlobalSidechainPumping) {
    exitCode = EXIT_CODE_HB19_PUMPING_SYMBOL;
    numericExitCode = EXIT_CODE_HB19_PUMPING_VIOLATION;
  }

  return {
    ok: !blocked,
    blocked,
    exitCode,
    numericExitCode,
    violations,
    warnings,
    hudSnapshot,
    hb17Results,
    hb12Result,
    hb18Result,
    hb19Result,
    evaluatedAtMs: Date.now()
  };
}

let renderJobCounter = 0;

/**
 * Creates RPC handlers for `render.preflight` and `render.start` to be mounted in
 * `VacStudioDaemon` (`server/index.ts`).
 */
export function createRenderPipelineHandlers(): RenderPipelineRpcHandlers {
  return {
    'render.preflight': (params: RenderPreflightInput = {}): RenderPreflightResult => {
      return runRenderPreflight(params);
    },

    'render.start': (params: RenderStartInput = {}): RenderStartResult => {
      const preflight = runRenderPreflight(params);
      if (preflight.blocked) {
        return {
          ok: false,
          blocked: true,
          jobId: null,
          status: 'BLOCKED_BY_PREFLIGHT',
          exitCode: preflight.exitCode,
          numericExitCode: preflight.numericExitCode,
          violations: preflight.violations,
          warnings: preflight.warnings,
          preflight
        };
      }

      renderJobCounter += 1;
      const jobId =
        params.jobId && params.jobId.trim().length > 0
          ? params.jobId.trim()
          : `vac_render_${Date.now()}_${String(renderJobCounter).padStart(4, '0')}`;

      return {
        ok: true,
        blocked: false,
        jobId,
        status: 'READY_FOR_RENDER',
        preflight
      };
    }
  };
}

export function isRenderPipelineMethod(method: string): method is keyof RenderPipelineRpcHandlers {
  return method === 'render.preflight' || method === 'render.start';
}
