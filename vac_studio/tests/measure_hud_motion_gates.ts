/**
 * Video-as-Code Studio - M3 Industrial Motion Gate HUD Verification Suite
 * Standard: ISO/IEC/IEEE 29148:2018 | PRD v2.1.0 §8.6 (TC-HUD-01, TC-HUD-02, TC-HUD-03)
 *
 * Verifies with zero synthetic shortcuts:
 *  - TC-HUD-01 (HB17): Text-layer spring reverse-overshoot intercept (> 1.5px + velocity reversal, < 16ms)
 *      * Positive control: damping=4, stiffness=200, mass=1 (PRD canonical) + analytical overshoot cross-check
 *      * Negative control: critically damped (damping=20, stiffness=100, mass=1) & overdamped (damping=29, stiffness=200)
 *      * Exact boundary: 1.49px overshoot (PASS) vs 1.51px overshoot (FAIL)
 *  - TC-HUD-02 (HB12): Frame visual fullness / Bento spatial occupancy (< 70%) on real 1920x1080 RGBA buffers
 *      * Positive control 1: isolated 100x100px icon over frames 180~240 (exact pixel count + yellow warning band)
 *      * Positive control 2: 42% Bento layout (PRD canonical 42% < 70%)
 *      * Negative control: balanced 78% Bento layout (>= 70%)
 *      * Exact boundary: 69% occupancy (FAIL) vs 70% occupancy (PASS)
 *      * Blank monochrome frame control (auto border background estimation -> 0% fullness -> FAIL)
 *  - TC-HUD-03 (HB18): 30-consecutive-frame static dead-hold intercept on real 1920x1080 RGBA buffers
 *      * Positive control: 60-frame static dead-hold (EXIT_CODE_HB18_LIVING_HOLD_VIOLATION = 18)
 *      * Exact boundary: 29 consecutive static frames (PASS) vs 30 consecutive static frames (FAIL)
 *      * Negative control: 60-frame Living Hold with 0.5 px/frame slow drift (PASS)
 *  - Unified HUD Snapshot aggregation check
 */

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import {
  EXIT_CODE_HB18_LIVING_HOLD_VIOLATION,
  EXIT_CODE_HB18_SYMBOL,
  EXIT_CODE_OK,
  HB18StaticHoldMonitor,
  buildMotionGateHudSnapshot,
  evaluateHB12FrameFullness,
  evaluateHB12WindowFullness,
  evaluateHB17SpringOvershoot,
  simulateSpringTrajectory
} from '../src/hud/motionGateTelemetry.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

export interface SubCaseResult {
  name: string;
  passed: boolean;
  details: Record<string, unknown>;
}

export interface HudMotionGatesSummary {
  suiteId: 'M3-HUD-MOTION-GATES';
  testCases: ['TC-HUD-01', 'TC-HUD-02', 'TC-HUD-03'];
  standard: 'ISO/IEC/IEEE 29148:2018 (PRD v2.1.0 §8.6)';
  evaluatedAt: string;
  results: {
    tcHud01_HB17: {
      verdict: 'PASSED' | 'FAILED';
      canonicalPeakOvershootPx: number;
      analyticalExpectedOvershootPx: number;
      evaluationTimeMs: number;
      cases: SubCaseResult[];
    };
    tcHud02_HB12: {
      verdict: 'PASSED' | 'FAILED';
      isolatedIconRawPixelRatio: number;
      sparse42OccupancyPercent: number;
      balanced78OccupancyPercent: number;
      frame1080pEvalTimeMs: number;
      cases: SubCaseResult[];
    };
    tcHud03_HB18: {
      verdict: 'PASSED' | 'FAILED';
      static60ExitCode: number;
      static60ExitCodeName: string;
      boundary29MaxStaticRun: number;
      boundary30MaxStaticRun: number;
      livingHoldMaxStaticRun: number;
      cases: SubCaseResult[];
    };
    hudSnapshotIntegration: {
      verdict: 'PASSED' | 'FAILED';
      cases: SubCaseResult[];
    };
  };
  totalSubCases: number;
  passedSubCases: number;
  verdict: 'PASSED' | 'FAILED';
  failureReason?: string;
}

// ============================================================================
// Real RGBA Buffer Painting Helpers (Zero Shortcuts)
// ============================================================================

function createSolidRgbaBuffer(
  width: number,
  height: number,
  r: number,
  g: number,
  b: number,
  a = 255
): Uint8ClampedArray {
  const buf = new Uint8ClampedArray(width * height * 4);
  for (let i = 0; i < buf.length; i += 4) {
    buf[i] = r;
    buf[i + 1] = g;
    buf[i + 2] = b;
    buf[i + 3] = a;
  }
  return buf;
}

function paintRectRgba(
  buf: Uint8ClampedArray,
  width: number,
  height: number,
  x0: number,
  y0: number,
  rectW: number,
  rectH: number,
  r: number,
  g: number,
  b: number,
  a = 255
): void {
  const startX = Math.max(0, Math.floor(x0));
  const endX = Math.min(width, Math.floor(x0 + rectW));
  const startY = Math.max(0, Math.floor(y0));
  const endY = Math.min(height, Math.floor(y0 + rectH));

  for (let y = startY; y < endY; y++) {
    let o = (y * width + startX) * 4;
    for (let x = startX; x < endX; x++) {
      buf[o] = r;
      buf[o + 1] = g;
      buf[o + 2] = b;
      buf[o + 3] = a;
      o += 4;
    }
  }
}

/**
 * Paints real visual Bento cards inside exactly `occupiedCellCount` cells of a 10x10 grid
 * on a real 1920x1080 RGBA canvas (with realistic card margins inside each cell).
 */
function buildBentoGridRgbaBuffer(
  width: number,
  height: number,
  occupiedCellCount: number,
  gridCols = 10,
  gridRows = 10
): Uint8ClampedArray {
  const buf = createSolidRgbaBuffer(width, height, 11, 12, 16, 255); // #0B0C10 dark ground
  const cellW = width / gridCols;
  const cellH = height / gridRows;
  const padX = Math.floor(cellW * 0.12);
  const padY = Math.floor(cellH * 0.12);

  let painted = 0;
  for (let r = 0; r < gridRows && painted < occupiedCellCount; r++) {
    for (let c = 0; c < gridCols && painted < occupiedCellCount; c++) {
      const x0 = Math.floor(c * cellW) + padX;
      const y0 = Math.floor(r * cellH) + padY;
      const rw = Math.max(4, Math.floor(cellW) - padX * 2);
      const rh = Math.max(4, Math.floor(cellH) - padY * 2);
      // Paint realistic Bento card surface (#263042) with accent header bar (#D4AF37)
      paintRectRgba(buf, width, height, x0, y0, rw, rh, 38, 48, 66, 255);
      paintRectRgba(buf, width, height, x0 + 6, y0 + 6, Math.max(2, rw - 12), 10, 212, 175, 55, 255);
      painted++;
    }
  }
  return buf;
}

/**
 * Builds a controlled damped oscillation trajectory whose exact discrete peak overshoot
 * past targetPx (0) equals `exactPeakOvershootPx` and then rebounds back to 0.
 */
function buildControlledOvershootTrajectory(exactPeakOvershootPx: number): number[] {
  const frames: number[] = [];
  // Approach from 80px -> 0px over frames 0..19
  for (let i = 0; i <= 19; i++) {
    const t = i / 19;
    frames.push(80 * (1 - t));
  }
  // Overshoot past 0 into negative territory to -exactPeakOvershootPx at frame 25, then rebound to 0
  const halfCycle = 12;
  for (let i = 1; i <= halfCycle; i++) {
    const theta = (Math.PI * i) / halfCycle;
    frames.push(-exactPeakOvershootPx * Math.sin(theta));
  }
  // Settle at target 0
  for (let i = 0; i < 10; i++) {
    frames.push(0);
  }
  return frames;
}

// ============================================================================
// TC-HUD-01: HB17 Text-Layer Spring Reverse-Overshoot Telemetry
// ============================================================================

function runTcHud01(): HudMotionGatesSummary['results']['tcHud01_HB17'] {
  const cases: SubCaseResult[] = [];

  // 1. Positive Control: PRD §8.6 canonical underdamped spring (damping: 4, stiffness: 200, mass: 1)
  const travelPx = 80;
  const underdampedSpring = { damping: 4, stiffness: 200, mass: 1 };
  const underdampedSamples = simulateSpringTrajectory({
    fromPx: travelPx,
    toPx: 0,
    fps: 60,
    durationFrames: 120,
    spring: underdampedSpring
  });
  const underdampedPositions = underdampedSamples.map((s) => s.positionPx);

  // Independent analytical ground truth for first overshoot peak:
  // M_p = |from - to| * exp(-pi * zeta / sqrt(1 - zeta^2))
  const zeta = underdampedSpring.damping / (2 * Math.sqrt(underdampedSpring.stiffness * underdampedSpring.mass));
  const analyticalExpectedOvershootPx = +(
    travelPx * Math.exp((-Math.PI * zeta) / Math.sqrt(1 - zeta * zeta))
  ).toFixed(4);

  // Warmup once to avoid cold JIT skew on <16ms latency check
  evaluateHB17SpringOvershoot({
    layerId: 'warmup',
    positionsPx: underdampedPositions,
    targetPx: 0,
    springConfig: underdampedSpring
  });

  const canonicalRes = evaluateHB17SpringOvershoot({
    layerId: 'hero-title-text',
    layerType: 'text',
    positionsPx: underdampedPositions,
    targetPx: 0,
    springConfig: underdampedSpring
  });

  const overshootAnalyticalErr = Math.abs(canonicalRes.peakOvershootPx - analyticalExpectedOvershootPx);
  const positiveOk =
    canonicalRes.violated === true &&
    canonicalRes.severity === 'BLOCKER' &&
    canonicalRes.hudIndicatorColor === 'RED' &&
    canonicalRes.exportLocked === true &&
    canonicalRes.withinFrameBudget === true &&
    canonicalRes.evaluationTimeMs < 16.0 &&
    canonicalRes.peakOvershootPx > 1.5 &&
    overshootAnalyticalErr < 0.5 &&
    canonicalRes.velocityReversalCount >= 2 &&
    canonicalRes.recommendedFix.damping === 20 &&
    canonicalRes.recommendedFix.mass === 1 &&
    canonicalRes.message === 'HB17 违规：检测到文本图层弹簧反向震颤';

  cases.push({
    name: 'HB17_positive_canonical_damping4_stiffness200',
    passed: positiveOk,
    details: {
      violated: canonicalRes.violated,
      exportLocked: canonicalRes.exportLocked,
      hudIndicatorColor: canonicalRes.hudIndicatorColor,
      peakOvershootPx: canonicalRes.peakOvershootPx,
      analyticalExpectedOvershootPx,
      overshootAnalyticalErr: +overshootAnalyticalErr.toFixed(4),
      velocityReversalCount: canonicalRes.velocityReversalCount,
      evaluationTimeMs: canonicalRes.evaluationTimeMs,
      recommendedFix: canonicalRes.recommendedFix,
      message: canonicalRes.message
    }
  });

  // 2. Negative Control: Critically damped spring (damping: 20, stiffness: 100, mass: 1 -> zeta = 1.0)
  const criticalSamples = simulateSpringTrajectory({
    fromPx: travelPx,
    toPx: 0,
    fps: 60,
    durationFrames: 120,
    spring: { damping: 20, stiffness: 100, mass: 1 }
  });
  const criticalRes = evaluateHB17SpringOvershoot({
    layerId: 'hero-title-text-critical',
    layerType: 'text',
    positionsPx: criticalSamples.map((s) => s.positionPx),
    targetPx: 0,
    springConfig: { damping: 20, stiffness: 100, mass: 1 }
  });

  const negativeCriticalOk =
    criticalRes.violated === false &&
    criticalRes.severity === 'PASS' &&
    criticalRes.hudIndicatorColor === 'GREEN' &&
    criticalRes.exportLocked === false &&
    criticalRes.peakOvershootPx === 0 &&
    criticalRes.velocityReversalCount === 0;

  cases.push({
    name: 'HB17_negative_critically_damped_damping20_stiffness100',
    passed: negativeCriticalOk,
    details: {
      violated: criticalRes.violated,
      exportLocked: criticalRes.exportLocked,
      peakOvershootPx: criticalRes.peakOvershootPx,
      velocityReversalCount: criticalRes.velocityReversalCount
    }
  });

  // 3. Negative Control: Overdamped spring for stiffness=200 (damping: 30, stiffness: 200, mass: 1 -> zeta > 1)
  const overdampedSamples = simulateSpringTrajectory({
    fromPx: travelPx,
    toPx: 0,
    fps: 60,
    durationFrames: 120,
    spring: { damping: 30, stiffness: 200, mass: 1 }
  });
  const overdampedRes = evaluateHB17SpringOvershoot({
    layerId: 'hero-title-text-overdamped',
    layerType: 'text',
    positionsPx: overdampedSamples.map((s) => s.positionPx),
    targetPx: 0,
    springConfig: { damping: 30, stiffness: 200, mass: 1 }
  });

  const negativeOverdampedOk =
    overdampedRes.violated === false &&
    overdampedRes.exportLocked === false &&
    overdampedRes.peakOvershootPx === 0 &&
    overdampedRes.velocityReversalCount === 0;

  cases.push({
    name: 'HB17_negative_overdamped_damping30_stiffness200',
    passed: negativeOverdampedOk,
    details: {
      violated: overdampedRes.violated,
      peakOvershootPx: overdampedRes.peakOvershootPx,
      velocityReversalCount: overdampedRes.velocityReversalCount
    }
  });

  // 4. Boundary Test: 1.49px (PASS) vs 1.51px (FAIL) overshoot
  const belowThresholdRes = evaluateHB17SpringOvershoot({
    layerId: 'boundary-1.49px',
    layerType: 'text',
    positionsPx: buildControlledOvershootTrajectory(1.49),
    targetPx: 0
  });
  const aboveThresholdRes = evaluateHB17SpringOvershoot({
    layerId: 'boundary-1.51px',
    layerType: 'text',
    positionsPx: buildControlledOvershootTrajectory(1.51),
    targetPx: 0
  });

  const boundaryOk =
    belowThresholdRes.violated === false &&
    belowThresholdRes.exportLocked === false &&
    Math.abs(belowThresholdRes.peakOvershootPx - 1.49) < 0.001 &&
    aboveThresholdRes.violated === true &&
    aboveThresholdRes.exportLocked === true &&
    Math.abs(aboveThresholdRes.peakOvershootPx - 1.51) < 0.001;

  cases.push({
    name: 'HB17_boundary_1.49px_pass_vs_1.51px_fail',
    passed: boundaryOk,
    details: {
      below149Violated: belowThresholdRes.violated,
      below149PeakPx: belowThresholdRes.peakOvershootPx,
      above151Violated: aboveThresholdRes.violated,
      above151PeakPx: aboveThresholdRes.peakOvershootPx
    }
  });

  // 5. Hardening (H2): NaN / Infinity trajectory samples MUST be rejected as violated: true
  const nanRes = evaluateHB17SpringOvershoot({
    layerId: 'adversarial-nan',
    layerType: 'text',
    positionsPx: [80, 40, Number.NaN, 0],
    targetPx: 0
  });
  const infRes = evaluateHB17SpringOvershoot({
    layerId: 'adversarial-infinity',
    layerType: 'text',
    positionsPx: [80, Number.POSITIVE_INFINITY, 0],
    targetPx: 0
  });
  const nonFiniteOk =
    nanRes.violated === true &&
    nanRes.severity === 'BLOCKER' &&
    nanRes.exportLocked === true &&
    infRes.violated === true &&
    infRes.severity === 'BLOCKER' &&
    infRes.exportLocked === true;

  cases.push({
    name: 'HB17_hardening_rejects_nan_and_infinity_samples',
    passed: nonFiniteOk,
    details: {
      nanViolated: nanRes.violated,
      nanFrame: nanRes.peakOvershootFrame,
      infViolated: infRes.violated,
      infFrame: infRes.peakOvershootFrame
    }
  });

  // 6. Hardening (H2): Monotonic overshoot past target + 1.5px that holds without rebound MUST fail
  const monotonicPosRes = evaluateHB17SpringOvershoot({
    layerId: 'adversarial-monotonic-overshoot-pos',
    layerType: 'text',
    positionsPx: [0, 25, 50, 75, 100, 103, 105, 105, 105],
    targetPx: 100
  });
  const monotonicNegRes = evaluateHB17SpringOvershoot({
    layerId: 'adversarial-monotonic-overshoot-neg',
    layerType: 'text',
    positionsPx: [100, 75, 50, 25, 0, -2, -5, -5, -5],
    targetPx: 0
  });
  const monotonicOk =
    monotonicPosRes.violated === true &&
    monotonicPosRes.exportLocked === true &&
    monotonicPosRes.peakOvershootPx === 5 &&
    monotonicPosRes.velocityReversalCount === 0 &&
    monotonicNegRes.violated === true &&
    monotonicNegRes.exportLocked === true &&
    monotonicNegRes.peakOvershootPx === 5 &&
    monotonicNegRes.velocityReversalCount === 0;

  cases.push({
    name: 'HB17_hardening_catches_monotonic_hold_overshoot',
    passed: monotonicOk,
    details: {
      posViolated: monotonicPosRes.violated,
      posPeakPx: monotonicPosRes.peakOvershootPx,
      posReversals: monotonicPosRes.velocityReversalCount,
      negViolated: monotonicNegRes.violated,
      negPeakPx: monotonicNegRes.peakOvershootPx,
      negReversals: monotonicNegRes.velocityReversalCount
    }
  });

  const allPassed = cases.every((c) => c.passed);
  return {
    verdict: allPassed ? 'PASSED' : 'FAILED',
    canonicalPeakOvershootPx: canonicalRes.peakOvershootPx,
    analyticalExpectedOvershootPx,
    evaluationTimeMs: canonicalRes.evaluationTimeMs,
    cases
  };
}

// ============================================================================
// TC-HUD-02: HB12 Frame Visual Fullness / Bento Occupancy on Real RGBA Buffers
// ============================================================================

function runTcHud02(): HudMotionGatesSummary['results']['tcHud02_HB12'] {
  const cases: SubCaseResult[] = [];
  const W = 1920;
  const H = 1080;

  // 1. Positive Control 1: PRD §8.6 isolated 100x100px icon at center during frames 180~240
  const isolatedIconBuf = createSolidRgbaBuffer(W, H, 11, 12, 16, 255);
  paintRectRgba(isolatedIconBuf, W, H, 910, 490, 100, 100, 226, 232, 240, 255);

  const singleIconRes = evaluateHB12FrameFullness(isolatedIconBuf, W, H, { frameIndex: 180 });
  const expectedRawPixelRatio = 10000 / (W * H); // 0.00482253...

  // Evaluate window 180..240 (sample 13 frames spanning 180..240 including endpoints 180 and 240)
  const windowFrames: Array<{ frameIndex: number; rgba: Uint8ClampedArray }> = [];
  for (let f = 180; f <= 240; f += 5) {
    windowFrames.push({ frameIndex: f, rgba: isolatedIconBuf });
  }
  const windowRes = evaluateHB12WindowFullness(windowFrames, W, H);

  const isolatedIconOk =
    singleIconRes.violated === true &&
    singleIconRes.activePixelCount === 10000 &&
    Math.abs(singleIconRes.rawActivePixelRatio - expectedRawPixelRatio) < 1e-6 &&
    singleIconRes.occupancyRatio < 0.7 &&
    singleIconRes.hudIndicatorColor === 'YELLOW' &&
    singleIconRes.severity === 'WARNING' &&
    windowRes.violated === true &&
    windowRes.startFrame === 180 &&
    windowRes.endFrame === 240 &&
    windowRes.warningBand.color === 'YELLOW' &&
    windowRes.message.includes('HB12 违规：画面充实度过低');

  cases.push({
    name: 'HB12_positive_isolated_100x100_icon_frames_180_240',
    passed: isolatedIconOk,
    details: {
      activePixelCount: singleIconRes.activePixelCount,
      rawActivePixelRatio: singleIconRes.rawActivePixelRatio,
      expectedRawPixelRatio: +expectedRawPixelRatio.toFixed(6),
      occupancyPercent: singleIconRes.occupancyPercent,
      windowStartFrame: windowRes.startFrame,
      windowEndFrame: windowRes.endFrame,
      warningBandColor: windowRes.warningBand.color,
      message: windowRes.message,
      frameEvalTimeMs: singleIconRes.evaluationTimeMs
    }
  });

  // 2. Positive Control 2: PRD §8.6 canonical 42% Bento occupancy violation
  const sparse42Buf = buildBentoGridRgbaBuffer(W, H, 42, 10, 10);
  const sparse42Res = evaluateHB12FrameFullness(sparse42Buf, W, H, { frameIndex: 200 });

  const sparse42Ok =
    sparse42Res.violated === true &&
    sparse42Res.occupancyPercent === 42 &&
    sparse42Res.occupiedCellCount === 42 &&
    sparse42Res.hudIndicatorColor === 'YELLOW' &&
    sparse42Res.message === 'HB12 违规：画面充实度过低（42%），违反 Bento 栅格平衡准则';

  cases.push({
    name: 'HB12_positive_sparse_42pct_bento_grid',
    passed: sparse42Ok,
    details: {
      violated: sparse42Res.violated,
      occupancyPercent: sparse42Res.occupancyPercent,
      occupiedCellCount: sparse42Res.occupiedCellCount,
      rawActivePixelRatio: sparse42Res.rawActivePixelRatio,
      message: sparse42Res.message
    }
  });

  // 3. Negative Control: Balanced 78% Bento grid layout (>= 70%)
  const balanced78Buf = buildBentoGridRgbaBuffer(W, H, 78, 10, 10);
  const balanced78Res = evaluateHB12FrameFullness(balanced78Buf, W, H, { frameIndex: 300 });

  const balanced78Ok =
    balanced78Res.violated === false &&
    balanced78Res.occupancyPercent === 78 &&
    balanced78Res.occupiedCellCount === 78 &&
    balanced78Res.hudIndicatorColor === 'GREEN' &&
    balanced78Res.severity === 'PASS';

  cases.push({
    name: 'HB12_negative_balanced_78pct_bento_grid',
    passed: balanced78Ok,
    details: {
      violated: balanced78Res.violated,
      occupancyPercent: balanced78Res.occupancyPercent,
      occupiedCellCount: balanced78Res.occupiedCellCount,
      rawActivePixelRatio: balanced78Res.rawActivePixelRatio
    }
  });

  // 4. Exact Boundary Test: 69% (FAIL) vs 70% (PASS)
  const boundary69Buf = buildBentoGridRgbaBuffer(W, H, 69, 10, 10);
  const boundary70Buf = buildBentoGridRgbaBuffer(W, H, 70, 10, 10);
  const boundary69Res = evaluateHB12FrameFullness(boundary69Buf, W, H, { frameIndex: 400 });
  const boundary70Res = evaluateHB12FrameFullness(boundary70Buf, W, H, { frameIndex: 401 });

  const boundaryOk =
    boundary69Res.violated === true &&
    boundary69Res.occupancyPercent === 69 &&
    boundary69Res.hudIndicatorColor === 'YELLOW' &&
    boundary70Res.violated === false &&
    boundary70Res.occupancyPercent === 70 &&
    boundary70Res.hudIndicatorColor === 'GREEN';

  cases.push({
    name: 'HB12_boundary_69pct_fail_vs_70pct_pass',
    passed: boundaryOk,
    details: {
      pct69Violated: boundary69Res.violated,
      pct69Occupancy: boundary69Res.occupancyPercent,
      pct70Violated: boundary70Res.violated,
      pct70Occupancy: boundary70Res.occupancyPercent
    }
  });

  // 5. Blank Monochrome Frame Control (auto border background estimation -> 0% fullness -> FAIL)
  const blankBuf = createSolidRgbaBuffer(W, H, 18, 22, 30, 255);
  const blankRes = evaluateHB12FrameFullness(blankBuf, W, H, { frameIndex: 500 });
  const blankOk =
    blankRes.violated === true &&
    blankRes.activePixelCount === 0 &&
    blankRes.occupancyRatio === 0;

  cases.push({
    name: 'HB12_positive_blank_monochrome_frame_zero_fullness',
    passed: blankOk,
    details: {
      violated: blankRes.violated,
      activePixelCount: blankRes.activePixelCount,
      occupancyRatio: blankRes.occupancyRatio,
      estimatedBackgroundRgb: blankRes.estimatedBackgroundRgb
    }
  });

  // 6. Hardening (H1a): Empty full-frame smooth gradient MUST score low / WARNING (not 100% PASS)
  const gradientBuf = new Uint8ClampedArray(W * H * 4);
  for (let y = 0; y < H; y++) {
    const g = Math.round(15 + (180 * y) / (H - 1));
    let o = y * W * 4;
    for (let x = 0; x < W; x++) {
      gradientBuf[o] = Math.round(10 + (200 * x) / (W - 1));
      gradientBuf[o + 1] = g;
      gradientBuf[o + 2] = 48;
      gradientBuf[o + 3] = 255;
      o += 4;
    }
  }
  const gradientRes = evaluateHB12FrameFullness(gradientBuf, W, H, { frameIndex: 510 });
  const gradientOk =
    gradientRes.violated === true &&
    gradientRes.severity === 'WARNING' &&
    gradientRes.occupancyPercent < 20;

  cases.push({
    name: 'HB12_hardening_smooth_gradient_empty_canvas_warns',
    passed: gradientOk,
    details: {
      violated: gradientRes.violated,
      occupancyPercent: gradientRes.occupancyPercent,
      activePixelCount: gradientRes.activePixelCount
    }
  });

  // 7. Hardening (H1b): 6% random salt-and-pepper noise MUST NOT false-pass (speckles rejected)
  const noiseBuf = createSolidRgbaBuffer(W, H, 11, 12, 16, 255);
  let prng = 0x12345678;
  for (let i = 0; i < W * H; i++) {
    prng = (Math.imul(prng, 1664525) + 1013904223) >>> 0;
    if ((prng / 4294967296) < 0.06) {
      const o = i * 4;
      const v = (prng & 1) === 0 ? 250 : 210;
      noiseBuf[o] = v;
      noiseBuf[o + 1] = v;
      noiseBuf[o + 2] = v;
    }
  }
  const noiseRes = evaluateHB12FrameFullness(noiseBuf, W, H, { frameIndex: 520 });
  const noiseOk =
    noiseRes.violated === true &&
    noiseRes.severity === 'WARNING' &&
    noiseRes.occupancyPercent < 20;

  cases.push({
    name: 'HB12_hardening_6pct_salt_pepper_noise_rejected',
    passed: noiseOk,
    details: {
      violated: noiseRes.violated,
      occupancyPercent: noiseRes.occupancyPercent,
      activePixelCount: noiseRes.activePixelCount
    }
  });

  // 8. Hardening (H1c): 1px thin grid over empty canvas MUST NOT score 100% PASS
  const gridBuf = createSolidRgbaBuffer(W, H, 11, 12, 16, 255);
  for (let y = 0; y < H; y++) {
    const isHLine = y % 20 === 0;
    let o = y * W * 4;
    for (let x = 0; x < W; x++) {
      if (isHLine || x % 20 === 0) {
        gridBuf[o] = 220;
        gridBuf[o + 1] = 220;
        gridBuf[o + 2] = 220;
      }
      o += 4;
    }
  }
  const gridRes = evaluateHB12FrameFullness(gridBuf, W, H, { frameIndex: 530 });
  const gridOk =
    gridRes.violated === true &&
    gridRes.severity === 'WARNING' &&
    gridRes.occupancyPercent < 20;

  cases.push({
    name: 'HB12_hardening_1px_thin_grid_rejected',
    passed: gridOk,
    details: {
      violated: gridRes.violated,
      occupancyPercent: gridRes.occupancyPercent,
      activePixelCount: gridRes.activePixelCount
    }
  });

  // 9. Hardening (H1d): Full-bleed textured/photographic image whose border differs from interior MUST PASS
  const photoBuf = new Uint8ClampedArray(W * H * 4);
  for (let y = 0; y < H; y++) {
    let o = y * W * 4;
    for (let x = 0; x < W; x++) {
      const isBorder = x < 8 || x >= W - 8 || y < 8 || y >= H - 8;
      if (isBorder) {
        // Distinct dark vignette/frame border
        photoBuf[o] = 20;
        photoBuf[o + 1] = 24;
        photoBuf[o + 2] = 32;
        photoBuf[o + 3] = 255;
      } else {
        // Rich multi-scale photographic/procedural texture across entire interior
        const wave1 = Math.sin(x * 0.045) * Math.cos(y * 0.038);
        const wave2 = Math.sin((x + y) * 0.09) * 0.5;
        const checker = ((x >> 4) ^ (y >> 4)) & 1 ? 28 : -28;
        photoBuf[o] = Math.max(0, Math.min(255, Math.round(110 + 55 * wave1 + checker)));
        photoBuf[o + 1] = Math.max(0, Math.min(255, Math.round(125 + 50 * wave2 - checker * 0.5)));
        photoBuf[o + 2] = Math.max(0, Math.min(255, Math.round(140 + 45 * (wave1 - wave2))));
        photoBuf[o + 3] = 255;
      }
      o += 4;
    }
  }
  const photoRes = evaluateHB12FrameFullness(photoBuf, W, H, { frameIndex: 540 });
  const photoOk =
    photoRes.violated === false &&
    photoRes.severity === 'PASS' &&
    photoRes.occupancyPercent >= 70;

  cases.push({
    name: 'HB12_hardening_full_bleed_textured_photo_passes',
    passed: photoOk,
    details: {
      violated: photoRes.violated,
      occupancyPercent: photoRes.occupancyPercent,
      occupiedCellCount: photoRes.occupiedCellCount
    }
  });

  const allPassed = cases.every((c) => c.passed);
  return {
    verdict: allPassed ? 'PASSED' : 'FAILED',
    isolatedIconRawPixelRatio: singleIconRes.rawActivePixelRatio,
    sparse42OccupancyPercent: sparse42Res.occupancyPercent,
    balanced78OccupancyPercent: balanced78Res.occupancyPercent,
    frame1080pEvalTimeMs: singleIconRes.evaluationTimeMs,
    cases
  };
}

// ============================================================================
// TC-HUD-03: HB18 30-Consecutive-Frame Static Dead-Hold Intercept
// ============================================================================

/**
 * Renders a real 1920x1080 RGBA frame with a moving card/title block at X position `cardX`.
 */
function renderCardFrameInto(
  scratchBuf: Uint8ClampedArray,
  width: number,
  height: number,
  cardX: number
): void {
  // Fill dark background (#0B0C10)
  for (let i = 0; i < scratchBuf.length; i += 4) {
    scratchBuf[i] = 11;
    scratchBuf[i + 1] = 12;
    scratchBuf[i + 2] = 16;
    scratchBuf[i + 3] = 255;
  }
  // Draw a hero card proportionally scaled to frame dimensions
  const cardW = Math.max(24, Math.floor(width * 0.1875));
  const cardH = Math.max(16, Math.floor(height * 0.148));
  const cardY = Math.floor((height - cardH) / 2);
  paintRectRgba(scratchBuf, width, height, cardX, cardY, cardW, cardH, 232, 238, 246, 255);
  paintRectRgba(
    scratchBuf,
    width,
    height,
    cardX + Math.max(2, Math.floor(cardW * 0.055)),
    cardY + Math.max(2, Math.floor(cardH * 0.125)),
    Math.max(10, Math.floor(cardW * 0.5)),
    Math.max(3, Math.floor(cardH * 0.15)),
    212,
    175,
    55,
    255
  );
}

function runStreamWithStaticWindow(
  width: number,
  height: number,
  leadMovingFrames: number,
  staticFrames: number,
  tailMovingFrames: number
) {
  const monitor = new HB18StaticHoldMonitor({ maxAllowedStaticFrames: 30 });
  const scratch = new Uint8ClampedArray(width * height * 4);
  let frameIdx = 0;
  const startX = Math.floor(width * 0.1);
  const stepX = Math.max(2, Math.floor(width * 0.002));

  // Lead-in moving frames
  for (let i = 0; i < leadMovingFrames; i++) {
    renderCardFrameInto(scratch, width, height, startX + i * stepX);
    monitor.pushFrame(frameIdx++, scratch, width, height);
  }

  // Static dead-hold window (frozen at exact same pixel position)
  const frozenX = startX + leadMovingFrames * stepX;
  renderCardFrameInto(scratch, width, height, frozenX);
  for (let i = 0; i < staticFrames; i++) {
    monitor.pushFrame(frameIdx++, scratch, width, height);
  }

  // Tail moving frames (resumes motion)
  for (let i = 1; i <= tailMovingFrames; i++) {
    renderCardFrameInto(scratch, width, height, frozenX + i * stepX);
    monitor.pushFrame(frameIdx++, scratch, width, height);
  }

  return monitor.getResult();
}

function runTcHud03(): HudMotionGatesSummary['results']['tcHud03_HB18'] {
  const cases: SubCaseResult[] = [];
  const W = 1920;
  const H = 1080;

  // 1. Positive Control: PRD §8.6 60-frame static dead-hold window
  const static60Res = runStreamWithStaticWindow(W, H, 10, 60, 5);
  const static60Ok =
    static60Res.violated === true &&
    static60Res.severity === 'BLOCKER' &&
    static60Res.hudIndicatorColor === 'RED' &&
    static60Res.exportLocked === true &&
    static60Res.exitCode === EXIT_CODE_HB18_LIVING_HOLD_VIOLATION &&
    static60Res.exitCodeName === EXIT_CODE_HB18_SYMBOL &&
    static60Res.maxConsecutiveStaticFrames === 60 &&
    static60Res.deadHoldWindows.length === 1 &&
    static60Res.deadHoldWindows[0].startFrame === 10 &&
    static60Res.deadHoldWindows[0].endFrame === 69 &&
    static60Res.deadHoldWindows[0].consecutiveStaticFrames === 60 &&
    static60Res.remediationGuidance.includes('检测到 60 帧死滞驻留') &&
    static60Res.remediationGuidance.includes('0.3~1.0 px/frame');

  cases.push({
    name: 'HB18_positive_60_frame_static_dead_hold',
    passed: static60Ok,
    details: {
      violated: static60Res.violated,
      exitCode: static60Res.exitCode,
      exitCodeName: static60Res.exitCodeName,
      maxConsecutiveStaticFrames: static60Res.maxConsecutiveStaticFrames,
      deadHoldWindows: static60Res.deadHoldWindows,
      remediationGuidance: static60Res.remediationGuidance,
      evaluationTimeMs: static60Res.evaluationTimeMs
    }
  });

  // 2. Exact Boundary A: 29 consecutive static frames -> MUST PASS
  const boundary29Res = runStreamWithStaticWindow(W, H, 5, 29, 5);
  const boundary29Ok =
    boundary29Res.violated === false &&
    boundary29Res.exportLocked === false &&
    boundary29Res.exitCode === EXIT_CODE_OK &&
    boundary29Res.exitCodeName === 'OK' &&
    boundary29Res.maxConsecutiveStaticFrames === 29 &&
    boundary29Res.deadHoldWindows.length === 0;

  cases.push({
    name: 'HB18_boundary_29_static_frames_pass',
    passed: boundary29Ok,
    details: {
      violated: boundary29Res.violated,
      exitCode: boundary29Res.exitCode,
      maxConsecutiveStaticFrames: boundary29Res.maxConsecutiveStaticFrames,
      deadHoldWindowsCount: boundary29Res.deadHoldWindows.length
    }
  });

  // 3. Exact Boundary B: 30 consecutive static frames -> MUST FAIL
  const boundary30Res = runStreamWithStaticWindow(W, H, 5, 30, 5);
  const boundary30Ok =
    boundary30Res.violated === true &&
    boundary30Res.exportLocked === true &&
    boundary30Res.exitCode === EXIT_CODE_HB18_LIVING_HOLD_VIOLATION &&
    boundary30Res.exitCodeName === EXIT_CODE_HB18_SYMBOL &&
    boundary30Res.maxConsecutiveStaticFrames === 30 &&
    boundary30Res.deadHoldWindows.length === 1 &&
    boundary30Res.deadHoldWindows[0].startFrame === 5 &&
    boundary30Res.deadHoldWindows[0].endFrame === 34 &&
    boundary30Res.deadHoldWindows[0].consecutiveStaticFrames === 30;

  cases.push({
    name: 'HB18_boundary_30_static_frames_fail',
    passed: boundary30Ok,
    details: {
      violated: boundary30Res.violated,
      exitCode: boundary30Res.exitCode,
      exitCodeName: boundary30Res.exitCodeName,
      maxConsecutiveStaticFrames: boundary30Res.maxConsecutiveStaticFrames,
      deadHoldWindows: boundary30Res.deadHoldWindows
    }
  });

  // 4. Negative Control: 60-frame Living Hold with real 0.5 px/frame drift -> MUST PASS
  const livingMonitor = new HB18StaticHoldMonitor({ maxAllowedStaticFrames: 30 });
  const livingScratch = new Uint8ClampedArray(W * H * 4);
  for (let f = 0; f < 60; f++) {
    // 0.5 px/frame integer-snapped drift -> shifts 1px every 2 frames (max static run = 2 << 30)
    const driftX = Math.floor(400 + f * 0.5);
    renderCardFrameInto(livingScratch, W, H, driftX);
    livingMonitor.pushFrame(f, livingScratch, W, H);
  }
  const livingRes = livingMonitor.getResult();
  const livingOk =
    livingRes.violated === false &&
    livingRes.exportLocked === false &&
    livingRes.exitCode === EXIT_CODE_OK &&
    livingRes.maxConsecutiveStaticFrames <= 2 &&
    livingRes.meanFrameDelta > 0;

  cases.push({
    name: 'HB18_negative_living_hold_0.5px_per_frame_drift',
    passed: livingOk,
    details: {
      violated: livingRes.violated,
      exitCode: livingRes.exitCode,
      maxConsecutiveStaticFrames: livingRes.maxConsecutiveStaticFrames,
      meanFrameDelta: livingRes.meanFrameDelta
    }
  });

  // 5. Hardening (H3): Adversarial 60-frame 1-LSB single-pixel blink evasion MUST BE CAUGHT as HB18 VIOLATION
  const blinkEvasionMonitor = new HB18StaticHoldMonitor({ maxAllowedStaticFrames: 30 });
  const blinkEvasionScratch = createSolidRgbaBuffer(W, H, 11, 12, 16, 255);
  for (let f = 0; f < 60; f++) {
    // Invisible 1-LSB toggle on pixel 0 every other frame (attempts to defeat dead-hold detector)
    blinkEvasionScratch[0] = f % 2 === 0 ? 11 : 12;
    blinkEvasionMonitor.pushFrame(f, blinkEvasionScratch, W, H);
  }
  const blinkEvasionRes = blinkEvasionMonitor.getResult();
  const blinkEvasionOk =
    blinkEvasionRes.violated === true &&
    blinkEvasionRes.exitCode === EXIT_CODE_HB18_LIVING_HOLD_VIOLATION &&
    blinkEvasionRes.maxConsecutiveStaticFrames === 60;

  cases.push({
    name: 'HB18_hardening_1lsb_single_pixel_blink_evasion_caught',
    passed: blinkEvasionOk,
    details: {
      violated: blinkEvasionRes.violated,
      exitCode: blinkEvasionRes.exitCode,
      maxConsecutiveStaticFrames: blinkEvasionRes.maxConsecutiveStaticFrames
    }
  });

  // 6. Hardening (H3): Real visible subtle alpha/RGB motion (4x4 = 16px indicator every 10 frames) -> MUST PASS
  const subtleAlphaMonitor = new HB18StaticHoldMonitor({ maxAllowedStaticFrames: 30 });
  const subtleAlphaScratch = createSolidRgbaBuffer(W, H, 11, 12, 16, 255);
  let subtleAlphaToggleChangedPixels = 0;
  for (let f = 0; f < 35; f++) {
    const alphaVal = Math.floor(f / 10) % 2 === 0 ? 255 : 0;
    for (let py = 0; py < 4; py++) {
      for (let px = 0; px < 4; px++) {
        subtleAlphaScratch[(py * W + px) * 4 + 3] = alphaVal;
      }
    }
    const m = subtleAlphaMonitor.pushFrame(f, subtleAlphaScratch, W, H);
    if (f === 10 && m) {
      subtleAlphaToggleChangedPixels = m.perceptualChangedPixelCount;
    }
  }
  const subtleAlphaRes = subtleAlphaMonitor.getResult();
  const subtleAlphaOk =
    subtleAlphaRes.violated === false &&
    subtleAlphaRes.exitCode === EXIT_CODE_OK &&
    subtleAlphaRes.maxConsecutiveStaticFrames === 10 &&
    subtleAlphaToggleChangedPixels === 16;

  cases.push({
    name: 'HB18_adversarial_1080p_visible_4x4_alpha_delta_not_static',
    passed: subtleAlphaOk,
    details: {
      violated: subtleAlphaRes.violated,
      exitCode: subtleAlphaRes.exitCode,
      maxConsecutiveStaticFrames: subtleAlphaRes.maxConsecutiveStaticFrames,
      toggleFrame10PerceptualChangedPixels: subtleAlphaToggleChangedPixels
    }
  });

  // 7. Hardening (H3): frameIndex gap handling (subsampling frame pushes cannot evade dead-hold)
  //    AND non-monotonic frameIndex throws
  const gapMonitor = new HB18StaticHoldMonitor({ maxAllowedStaticFrames: 30 });
  const gapScratch = createSolidRgbaBuffer(320, 180, 11, 12, 16, 255);
  gapMonitor.pushFrame(0, gapScratch, 320, 180);
  gapMonitor.pushFrame(15, gapScratch, 320, 180);
  gapMonitor.pushFrame(29, gapScratch, 320, 180); // 0..29 inclusive = 30 consecutive static frames
  const gapRes = gapMonitor.getResult();

  let nonMonotonicRejected = false;
  try {
    gapMonitor.pushFrame(29, gapScratch, 320, 180); // duplicate frameIndex must throw
  } catch {
    nonMonotonicRejected = true;
  }

  const gapOk =
    gapRes.violated === true &&
    gapRes.exitCode === EXIT_CODE_HB18_LIVING_HOLD_VIOLATION &&
    gapRes.maxConsecutiveStaticFrames === 30 &&
    gapRes.frameGapCount === 2 &&
    nonMonotonicRejected === true;

  cases.push({
    name: 'HB18_hardening_frameIndex_gap_and_monotonicity',
    passed: gapOk,
    details: {
      violated: gapRes.violated,
      maxConsecutiveStaticFrames: gapRes.maxConsecutiveStaticFrames,
      frameGapCount: gapRes.frameGapCount,
      maxFrameGap: gapRes.maxFrameGap,
      nonMonotonicRejected
    }
  });

  const allPassed = cases.every((c) => c.passed);
  return {
    verdict: allPassed ? 'PASSED' : 'FAILED',
    static60ExitCode: static60Res.exitCode,
    static60ExitCodeName: static60Res.exitCodeName,
    boundary29MaxStaticRun: boundary29Res.maxConsecutiveStaticFrames,
    boundary30MaxStaticRun: boundary30Res.maxConsecutiveStaticFrames,
    livingHoldMaxStaticRun: livingRes.maxConsecutiveStaticFrames,
    cases
  };
}

// ============================================================================
// Unified HUD Snapshot Integration Check
// ============================================================================

function runHudSnapshotIntegration(): HudMotionGatesSummary['results']['hudSnapshotIntegration'] {
  const cases: SubCaseResult[] = [];

  const hb17Fail = evaluateHB17SpringOvershoot({
    layerId: 'title',
    positionsPx: buildControlledOvershootTrajectory(4.0),
    targetPx: 0
  });
  const hb12Fail = evaluateHB12FrameFullness(buildBentoGridRgbaBuffer(320, 180, 42, 10, 10), 320, 180, {
    frameIndex: 180
  });
  const hb18Fail = runStreamWithStaticWindow(160, 90, 2, 30, 2);

  const violatedSnap = buildMotionGateHudSnapshot({
    evaluatedAtFrame: 180,
    hb17: hb17Fail,
    hb12: hb12Fail,
    hb18: hb18Fail
  });

  const violatedOk =
    violatedSnap.exportLocked === true &&
    violatedSnap.preflightExitCode === EXIT_CODE_HB18_LIVING_HOLD_VIOLATION &&
    violatedSnap.alerts.length === 3 &&
    violatedSnap.alerts.some((a) => a.ruleId === 'HB17' && a.hudIndicatorColor === 'RED') &&
    violatedSnap.alerts.some((a) => a.ruleId === 'HB12' && a.hudIndicatorColor === 'YELLOW') &&
    violatedSnap.alerts.some((a) => a.ruleId === 'HB18' && a.hudIndicatorColor === 'RED');

  cases.push({
    name: 'HUD_snapshot_aggregates_all_violations_and_locks_export',
    passed: violatedOk,
    details: {
      exportLocked: violatedSnap.exportLocked,
      preflightExitCode: violatedSnap.preflightExitCode,
      alertCount: violatedSnap.alerts.length
    }
  });

  const hb17Pass = evaluateHB17SpringOvershoot({
    layerId: 'title',
    positionsPx: simulateSpringTrajectory({
      fromPx: 80,
      toPx: 0,
      fps: 60,
      durationFrames: 60,
      spring: { damping: 20, stiffness: 100, mass: 1 }
    }).map((s) => s.positionPx),
    targetPx: 0
  });
  const hb12Pass = evaluateHB12FrameFullness(buildBentoGridRgbaBuffer(320, 180, 80, 10, 10), 320, 180, {
    frameIndex: 180
  });
  const hb18Pass = runStreamWithStaticWindow(160, 90, 2, 29, 2);

  const cleanSnap = buildMotionGateHudSnapshot({
    evaluatedAtFrame: 180,
    hb17: hb17Pass,
    hb12: hb12Pass,
    hb18: hb18Pass
  });

  const cleanOk =
    cleanSnap.exportLocked === false &&
    cleanSnap.preflightExitCode === EXIT_CODE_OK &&
    cleanSnap.alerts.length === 0;

  cases.push({
    name: 'HUD_snapshot_clean_when_all_gates_pass',
    passed: cleanOk,
    details: {
      exportLocked: cleanSnap.exportLocked,
      preflightExitCode: cleanSnap.preflightExitCode,
      alertCount: cleanSnap.alerts.length
    }
  });

  return {
    verdict: cases.every((c) => c.passed) ? 'PASSED' : 'FAILED',
    cases
  };
}

// ============================================================================
// Main Runner
// ============================================================================

export async function runHudMotionGatesSuite(): Promise<HudMotionGatesSummary> {
  console.log('\n' + '='.repeat(80));
  console.log('M3 GATE: INDUSTRIAL MOTION GATE HUD ENGINE (TC-HUD-01, TC-HUD-02, TC-HUD-03)');
  console.log('Criteria: HB17 (>1.5px overshoot, <16ms) | HB12 (<70% RGBA Bento) | HB18 (29 pass / 30 fail)');
  console.log('='.repeat(80));

  const tcHud01_HB17 = runTcHud01();
  const tcHud02_HB12 = runTcHud02();
  const tcHud03_HB18 = runTcHud03();
  const hudSnapshotIntegration = runHudSnapshotIntegration();

  const allCases = [
    ...tcHud01_HB17.cases,
    ...tcHud02_HB12.cases,
    ...tcHud03_HB18.cases,
    ...hudSnapshotIntegration.cases
  ];
  const passedSubCases = allCases.filter((c) => c.passed).length;
  const totalSubCases = allCases.length;
  const failedCases = allCases.filter((c) => !c.passed).map((c) => c.name);
  const allPassed = failedCases.length === 0;

  const summary: HudMotionGatesSummary = {
    suiteId: 'M3-HUD-MOTION-GATES',
    testCases: ['TC-HUD-01', 'TC-HUD-02', 'TC-HUD-03'],
    standard: 'ISO/IEC/IEEE 29148:2018 (PRD v2.1.0 §8.6)',
    evaluatedAt: new Date().toISOString(),
    results: {
      tcHud01_HB17,
      tcHud02_HB12,
      tcHud03_HB18,
      hudSnapshotIntegration
    },
    totalSubCases,
    passedSubCases,
    verdict: allPassed ? 'PASSED' : 'FAILED',
    failureReason: allPassed ? undefined : `Failed sub-cases: ${failedCases.join(', ')}`
  };

  const outDirs = [
    path.resolve(__dirname, '..', '..', 'tests', 'm3_gate'),
    path.resolve(__dirname, 'm3_gate')
  ];
  for (const dir of outDirs) {
    if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(
      path.join(dir, 'hud_motion_gates_summary.json'),
      JSON.stringify(summary, null, 2),
      'utf-8'
    );
  }

  console.log(`\n[TC-HUD-01 HB17] ${tcHud01_HB17.verdict} | Peak=${tcHud01_HB17.canonicalPeakOvershootPx}px (analytical=${tcHud01_HB17.analyticalExpectedOvershootPx}px) | Eval=${tcHud01_HB17.evaluationTimeMs}ms`);
  console.log(`[TC-HUD-02 HB12] ${tcHud02_HB12.verdict} | IconRaw=${(tcHud02_HB12.isolatedIconRawPixelRatio * 100).toFixed(2)}% | Sparse42=${tcHud02_HB12.sparse42OccupancyPercent}% | Balanced78=${tcHud02_HB12.balanced78OccupancyPercent}% | 1080pEval=${tcHud02_HB12.frame1080pEvalTimeMs}ms`);
  console.log(`[TC-HUD-03 HB18] ${tcHud03_HB18.verdict} | Static60=${tcHud03_HB18.static60ExitCodeName}(${tcHud03_HB18.static60ExitCode}) | Boundary29=${tcHud03_HB18.boundary29MaxStaticRun}f(PASS) | Boundary30=${tcHud03_HB18.boundary30MaxStaticRun}f(FAIL) | LivingHold=${tcHud03_HB18.livingHoldMaxStaticRun}f(PASS)`);
  console.log(`[HUD-SNAPSHOT ] ${hudSnapshotIntegration.verdict}`);
  console.log(`\nM3 HUD MOTION GATES VERDICT: ${summary.verdict} (${passedSubCases}/${totalSubCases} sub-cases passed)`);

  return summary;
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  runHudMotionGatesSuite()
    .then((s) => {
      if (s.verdict !== 'PASSED') process.exit(1);
    })
    .catch((err) => {
      console.error('[M3-HUD-GATES-FATAL]', err);
      process.exit(1);
    });
}
