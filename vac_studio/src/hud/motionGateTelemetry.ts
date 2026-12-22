/**
 * Video-as-Code Studio - M3 Industrial Motion Gate HUD Telemetry Engine
 * Standard: ISO/IEC/IEEE 29148:2018 | PRD v2.1.0 §0, §5.1.2 & §8.6
 *
 * Implements real-time telemetry evaluators and pre-flight gates:
 *  - HB17 (TC-HUD-01): Text-layer spring reverse-overshoot intercept (> 1.5px overshoot + velocity reversal)
 *  - HB12 (TC-HUD-02): Frame visual fullness / Bento spatial occupancy violation (< 70%) on real RGBA buffers
 *  - HB18 (TC-HUD-03): 30-consecutive-frame static dead-hold intercept on real RGBA frame-to-frame deltas
 *
 * Browser + Node.js isomorphic (zero Node-only imports; safe for Vite bundle & tsx test runner).
 */

export const EXIT_CODE_OK = 0;
export const EXIT_CODE_HB17_SPRING_OVERSHOOT = 17;
export const EXIT_CODE_HB18_LIVING_HOLD_VIOLATION = 18;
export const EXIT_CODE_HB18_SYMBOL = 'EXIT_CODE_HB18_LIVING_HOLD_VIOLATION' as const;

export type HardBanRuleId = 'HB12' | 'HB17' | 'HB18';
export type AlertSeverity = 'PASS' | 'WARNING' | 'BLOCKER';
export type HudIndicatorColor = 'GREEN' | 'YELLOW' | 'RED';

const IS_LITTLE_ENDIAN = (() => {
  const buf = new ArrayBuffer(4);
  new DataView(buf).setUint32(0, 0x01020304, true);
  return new Uint8Array(buf)[0] === 0x04;
})();

function nowMs(): number {
  return typeof performance !== 'undefined' && typeof performance.now === 'function'
    ? performance.now()
    : Date.now();
}

// ============================================================================
// HB17 (TC-HUD-01): Text-Layer Spring Reverse-Overshoot Telemetry
// ============================================================================

export interface SpringPhysicsConfig {
  damping: number;
  stiffness: number;
  mass?: number;
  initialVelocityPxPerSec?: number;
}

export interface SpringTrajectorySimulationOptions {
  fromPx: number;
  toPx: number;
  fps?: number;
  durationFrames?: number;
  spring: SpringPhysicsConfig;
}

export interface SpringTrajectorySample {
  frame: number;
  timeSec: number;
  positionPx: number;
  velocityPxPerFrame: number;
}

/**
 * Exact analytical solution of the 2nd-order damped harmonic oscillator:
 *   m * x'' + c * x' + k * (x - x_target) = 0
 * Computes real physical displacement at discrete frames without shortcuts.
 */
export function simulateSpringTrajectory(
  options: SpringTrajectorySimulationOptions
): SpringTrajectorySample[] {
  const { fromPx, toPx, spring } = options;
  const fps = options.fps ?? 60;
  const durationFrames = options.durationFrames ?? 120;
  const mass = spring.mass ?? 1;
  const damping = spring.damping;
  const stiffness = spring.stiffness;
  const v0 = spring.initialVelocityPxPerSec ?? 0;

  if (!Number.isFinite(fps) || fps <= 0) {
    throw new Error(`[HB17] Invalid fps: ${fps}`);
  }
  if (!Number.isInteger(durationFrames) || durationFrames < 2) {
    throw new Error(`[HB17] Invalid durationFrames: ${durationFrames}`);
  }
  if (!Number.isFinite(mass) || mass <= 0 || !Number.isFinite(stiffness) || stiffness <= 0 || !Number.isFinite(damping) || damping < 0) {
    throw new Error(`[HB17] Invalid spring parameters: damping=${damping}, stiffness=${stiffness}, mass=${mass}`);
  }

  const omega0 = Math.sqrt(stiffness / mass);
  const zeta = damping / (2 * Math.sqrt(stiffness * mass));
  const u0 = fromPx - toPx;

  const samples: SpringTrajectorySample[] = new Array(durationFrames);
  let prevPos = fromPx;

  for (let frame = 0; frame < durationFrames; frame++) {
    const t = frame / fps;
    let u: number;

    if (zeta < 1 - 1e-9) {
      // Underdamped oscillatory regime
      const omegaD = omega0 * Math.sqrt(1 - zeta * zeta);
      const decay = Math.exp(-zeta * omega0 * t);
      const cosTerm = u0 * Math.cos(omegaD * t);
      const sinTerm = ((v0 + zeta * omega0 * u0) / omegaD) * Math.sin(omegaD * t);
      u = decay * (cosTerm + sinTerm);
    } else if (zeta > 1 + 1e-9) {
      // Overdamped non-oscillatory regime
      const sqrtTerm = Math.sqrt(zeta * zeta - 1);
      const r1 = -omega0 * (zeta - sqrtTerm);
      const r2 = -omega0 * (zeta + sqrtTerm);
      const a = (v0 - r2 * u0) / (r1 - r2);
      const b = u0 - a;
      u = a * Math.exp(r1 * t) + b * Math.exp(r2 * t);
    } else {
      // Critically damped regime
      u = Math.exp(-omega0 * t) * (u0 + (v0 + omega0 * u0) * t);
    }

    const positionPx = toPx + u;
    const velocityPxPerFrame = frame === 0 ? 0 : positionPx - prevPos;
    samples[frame] = {
      frame,
      timeSec: t,
      positionPx,
      velocityPxPerFrame
    };
    prevPos = positionPx;
  }

  return samples;
}

export interface HB17EvaluationInput {
  layerId: string;
  layerType?: 'text' | 'shape' | 'camera';
  positionsPx: readonly number[];
  targetPx: number;
  overshootThresholdPx?: number;
  springConfig?: SpringPhysicsConfig;
}

export interface HB17RecommendedFix {
  damping: number;
  mass: number;
  criticalDamping?: number;
  dampingRatioCurrent?: number;
}

export interface HB17EvaluationResult {
  ruleId: 'HB17';
  layerId: string;
  violated: boolean;
  severity: AlertSeverity;
  hudIndicatorColor: HudIndicatorColor;
  exportLocked: boolean;
  message: string;
  peakOvershootPx: number;
  peakOvershootFrame: number;
  overshootThresholdPx: number;
  velocityReversalCount: number;
  firstReversalFrame: number;
  maxReverseVelocityPxPerFrame: number;
  recommendedFix: HB17RecommendedFix;
  evaluationTimeMs: number;
  withinFrameBudget: boolean;
}

/**
 * Evaluates a real displacement trajectory (px per frame) for HB17 text-layer
 * spring reverse-overshoot violations:
 *  - Computes primary approach travel direction from start -> target.
 *  - Integrates frame-to-frame velocity and detects velocity sign reversals.
 *  - Detects peak absolute overshoot displacement past targetPx.
 *  - Triggers BLOCKER + RED HUD alert + export lock when peak overshoot > 1.5px
 *    with reverse-overshoot velocity sign reversal.
 */
export function evaluateHB17SpringOvershoot(input: HB17EvaluationInput): HB17EvaluationResult {
  const t0 = nowMs();
  const {
    layerId,
    positionsPx,
    targetPx,
    overshootThresholdPx = 1.5,
    springConfig
  } = input;

  if (!positionsPx || positionsPx.length < 2) {
    throw new Error(`[HB17] Trajectory requires at least 2 frames for layer "${layerId}"`);
  }

  const startPx = positionsPx[0];
  let travelDir = Math.sign(targetPx - startPx);

  if (travelDir === 0) {
    for (let i = 1; i < positionsPx.length; i++) {
      const dv = positionsPx[i] - positionsPx[i - 1];
      if (Math.abs(dv) > 1e-9) {
        travelDir = Math.sign(dv);
        break;
      }
    }
  }

  let peakOvershootPx = 0;
  let peakOvershootFrame = -1;
  let velocityReversalCount = 0;
  let firstReversalFrame = -1;
  let maxReverseVelocityPxPerFrame = 0;

  let prevVelocitySign = 0;
  const VELOCITY_EPS = 1e-6;

  for (let i = 1; i < positionsPx.length; i++) {
    const pos = positionsPx[i];
    const vel = pos - positionsPx[i - 1];

    // Signed overshoot past target along the approach travel direction
    if (travelDir !== 0) {
      const signedOvershoot = travelDir * (pos - targetPx);
      if (signedOvershoot > peakOvershootPx) {
        peakOvershootPx = signedOvershoot;
        peakOvershootFrame = i;
      }

      // Reverse velocity opposes the initial approach travel direction
      const reverseVel = -travelDir * vel;
      if (reverseVel > maxReverseVelocityPxPerFrame) {
        maxReverseVelocityPxPerFrame = reverseVel;
      }
    }

    const currSign = Math.abs(vel) > VELOCITY_EPS ? Math.sign(vel) : 0;
    if (currSign !== 0) {
      if (prevVelocitySign !== 0 && currSign !== prevVelocitySign) {
        velocityReversalCount++;
        if (firstReversalFrame === -1) {
          firstReversalFrame = i;
        }
      }
      prevVelocitySign = currSign;
    }
  }

  // Violation requires crossing past target by > threshold AND exhibiting reverse rebound
  const isTextLayer = (input.layerType ?? 'text') === 'text';
  const violated =
    isTextLayer &&
    peakOvershootPx > overshootThresholdPx &&
    velocityReversalCount > 0;

  const recommendedFix: HB17RecommendedFix = {
    damping: 20,
    mass: 1
  };
  if (springConfig && springConfig.stiffness > 0) {
    const m = springConfig.mass ?? 1;
    const cCrit = 2 * Math.sqrt(springConfig.stiffness * m);
    recommendedFix.criticalDamping = +cCrit.toFixed(3);
    recommendedFix.dampingRatioCurrent = +(springConfig.damping / cCrit).toFixed(4);
  }

  const evaluationTimeMs = +(nowMs() - t0).toFixed(4);

  return {
    ruleId: 'HB17',
    layerId,
    violated,
    severity: violated ? 'BLOCKER' : 'PASS',
    hudIndicatorColor: violated ? 'RED' : 'GREEN',
    exportLocked: violated,
    message: violated
      ? 'HB17 违规：检测到文本图层弹簧反向震颤'
      : 'HB17 合规：文本图层阻尼收敛无反向过冲',
    peakOvershootPx: +peakOvershootPx.toFixed(4),
    peakOvershootFrame,
    overshootThresholdPx,
    velocityReversalCount,
    firstReversalFrame,
    maxReverseVelocityPxPerFrame: +maxReverseVelocityPxPerFrame.toFixed(4),
    recommendedFix,
    evaluationTimeMs,
    withinFrameBudget: evaluationTimeMs <= 16.0
  };
}

// ============================================================================
// HB12 (TC-HUD-02): Frame Visual Fullness / Bento Occupancy on Real RGBA Buffers
// ============================================================================

export interface RgbColor {
  r: number;
  g: number;
  b: number;
}

export interface HB12EvaluationOptions {
  /** Minimum fullness ratio required (PRD §8.6 default: 0.70 = 70%). */
  minFullnessRatio?: number;
  /** Spatial Bento grid columns (default: 10). */
  gridCols?: number;
  /** Spatial Bento grid rows (default: 10). */
  gridRows?: number;
  /** Minimum active pixel fraction inside a Bento cell to count as occupied (default: 0.05). */
  cellMinFillRatio?: number;
  /** Minimum per-channel mean RGB delta from background to classify pixel as active (default: 12). */
  colorDeltaThreshold?: number;
  /** Minimum alpha to classify pixel as visible (default: 16). */
  alphaThreshold?: number;
  /** Optional explicit background RGB. If omitted, estimated from RGBA frame border pixels. */
  backgroundRgb?: RgbColor;
  /** Optional frame index metadata. */
  frameIndex?: number;
}

export interface HB12FrameFullnessResult {
  ruleId: 'HB12';
  frameIndex: number;
  width: number;
  height: number;
  violated: boolean;
  severity: AlertSeverity;
  hudIndicatorColor: HudIndicatorColor;
  message: string;
  /** Effective Bento spatial occupancy ratio in [0, 1]. */
  occupancyRatio: number;
  occupancyPercent: number;
  minFullnessRatio: number;
  /** Raw foreground pixel ratio in [0, 1]. */
  rawActivePixelRatio: number;
  activePixelCount: number;
  totalPixelCount: number;
  occupiedCellCount: number;
  totalCellCount: number;
  /** Bounding box coverage of all active pixels in [0, 1]. */
  boundingBoxCoverageRatio: number;
  estimatedBackgroundRgb: RgbColor;
  evaluationTimeMs: number;
}

export interface HB12WindowFullnessResult {
  ruleId: 'HB12';
  startFrame: number;
  endFrame: number;
  frameCount: number;
  violated: boolean;
  severity: AlertSeverity;
  hudIndicatorColor: HudIndicatorColor;
  message: string;
  meanOccupancyRatio: number;
  meanOccupancyPercent: number;
  minOccupancyRatio: number;
  maxOccupancyRatio: number;
  minFullnessRatio: number;
  violatingFrameCount: number;
  warningBand: {
    startFrame: number;
    endFrame: number;
    color: 'YELLOW' | 'NONE';
    label: string;
  };
  evaluationTimeMs: number;
}

function validateRgbaBuffer(rgba: Uint8ClampedArray, width: number, height: number, tag: string): void {
  if (!Number.isInteger(width) || !Number.isInteger(height) || width <= 0 || height <= 0) {
    throw new Error(`[${tag}] Invalid frame dimensions: ${width}x${height}`);
  }
  const expectedLen = width * height * 4;
  if (rgba.length !== expectedLen) {
    throw new Error(
      `[${tag}] RGBA buffer length mismatch: expected ${expectedLen} bytes for ${width}x${height}, got ${rgba.length}`
    );
  }
}

/**
 * Estimates canvas background color by sampling the 4 edges of the real RGBA frame
 * and finding the quantized mode color (robust against single UI elements touching an edge).
 */
function estimateBackgroundRgbFromBorder(rgba: Uint8ClampedArray, width: number, height: number): RgbColor {
  const counts = new Map<number, { count: number; rSum: number; gSum: number; bSum: number }>();
  const stepX = Math.max(1, Math.floor(width / 64));
  const stepY = Math.max(1, Math.floor(height / 36));

  const samplePixel = (x: number, y: number) => {
    const o = (y * width + x) * 4;
    if (rgba[o + 3] < 16) return;
    const r = rgba[o];
    const g = rgba[o + 1];
    const b = rgba[o + 2];
    const key = ((r >> 3) << 10) | ((g >> 3) << 5) | (b >> 3);
    const entry = counts.get(key);
    if (entry) {
      entry.count++;
      entry.rSum += r;
      entry.gSum += g;
      entry.bSum += b;
    } else {
      counts.set(key, { count: 1, rSum: r, gSum: g, bSum: b });
    }
  };

  for (let x = 0; x < width; x += stepX) {
    samplePixel(x, 0);
    samplePixel(x, height - 1);
  }
  for (let y = 0; y < height; y += stepY) {
    samplePixel(0, y);
    samplePixel(width - 1, y);
  }

  let best: { count: number; rSum: number; gSum: number; bSum: number } | null = null;
  for (const entry of counts.values()) {
    if (!best || entry.count > best.count) {
      best = entry;
    }
  }

  if (!best) {
    return { r: 0, g: 0, b: 0 };
  }
  return {
    r: Math.round(best.rSum / best.count),
    g: Math.round(best.gSum / best.count),
    b: Math.round(best.bSum / best.count)
  };
}

/**
 * Computes real pixel-level visual fullness and Bento spatial grid occupancy
 * directly on a raw RGBA Uint8ClampedArray buffer.
 */
export function evaluateHB12FrameFullness(
  rgba: Uint8ClampedArray,
  width: number,
  height: number,
  options: HB12EvaluationOptions = {}
): HB12FrameFullnessResult {
  const t0 = nowMs();
  validateRgbaBuffer(rgba, width, height, 'HB12');

  const minFullnessRatio = options.minFullnessRatio ?? 0.7;
  const gridCols = options.gridCols ?? 10;
  const gridRows = options.gridRows ?? 10;
  const cellMinFillRatio = options.cellMinFillRatio ?? 0.05;
  const colorDeltaThreshold = options.colorDeltaThreshold ?? 12;
  const alphaThreshold = options.alphaThreshold ?? 16;
  const frameIndex = options.frameIndex ?? 0;

  if (!Number.isInteger(gridCols) || !Number.isInteger(gridRows) || gridCols <= 0 || gridRows <= 0) {
    throw new Error(`[HB12] Invalid Bento grid dimensions: ${gridCols}x${gridRows}`);
  }

  const bg = options.backgroundRgb ?? estimateBackgroundRgbFromBorder(rgba, width, height);
  const bgR = bg.r;
  const bgG = bg.g;
  const bgB = bg.b;
  const thresholdSum3 = colorDeltaThreshold * 3;

  const totalCells = gridCols * gridRows;
  const cellActiveCounts = new Uint32Array(totalCells);
  const cellTotalCounts = new Uint32Array(totalCells);

  // Precompute x->col and y->row lookup tables for branch-free inner loop
  const xToCol = new Uint16Array(width);
  for (let x = 0; x < width; x++) {
    xToCol[x] = Math.min(gridCols - 1, Math.floor((x * gridCols) / width));
  }
  const yToRow = new Uint16Array(height);
  for (let y = 0; y < height; y++) {
    yToRow[y] = Math.min(gridRows - 1, Math.floor((y * gridRows) / height));
  }

  // Exact pixel count per cell (handles non-divisible resolutions like 1920/10, 1080/10, etc.)
  const colWidths = new Uint32Array(gridCols);
  for (let x = 0; x < width; x++) colWidths[xToCol[x]]++;
  const rowHeights = new Uint32Array(gridRows);
  for (let y = 0; y < height; y++) rowHeights[yToRow[y]]++;
  for (let r = 0; r < gridRows; r++) {
    for (let c = 0; c < gridCols; c++) {
      cellTotalCounts[r * gridCols + c] = rowHeights[r] * colWidths[c];
    }
  }

  let activePixelCount = 0;
  let minX = width;
  let maxX = -1;
  let minY = height;
  let maxY = -1;

  const canUseU32 = IS_LITTLE_ENDIAN && (rgba.byteOffset & 3) === 0;
  if (canUseU32) {
    const rgba32 = new Uint32Array(rgba.buffer, rgba.byteOffset, width * height);
    const bgPackedOpaque = ((255 << 24) | (bgB << 16) | (bgG << 8) | bgR) >>> 0;

    for (let y = 0; y < height; y++) {
      const rowBaseCell = yToRow[y] * gridCols;
      const rowStart = y * width;
      let rowHasActive = false;

      for (let x = 0; x < width; x++) {
        const p = rgba32[rowStart + x];
        if (p === bgPackedOpaque) continue;

        const a = (p >>> 24) & 0xff;
        if (a > alphaThreshold) {
          let dr = (p & 0xff) - bgR;
          if (dr < 0) dr = -dr;
          let dg = ((p >>> 8) & 0xff) - bgG;
          if (dg < 0) dg = -dg;
          let db = ((p >>> 16) & 0xff) - bgB;
          if (db < 0) db = -db;

          if (dr + dg + db > thresholdSum3) {
            activePixelCount++;
            cellActiveCounts[rowBaseCell + xToCol[x]]++;
            rowHasActive = true;
            if (x < minX) minX = x;
            if (x > maxX) maxX = x;
          }
        }
      }

      if (rowHasActive) {
        if (y < minY) minY = y;
        if (y > maxY) maxY = y;
      }
    }
  } else {
    for (let y = 0; y < height; y++) {
      const rowBaseCell = yToRow[y] * gridCols;
      let rowOffset = y * width * 4;
      let rowHasActive = false;

      for (let x = 0; x < width; x++) {
        const a = rgba[rowOffset + 3];
        if (a > alphaThreshold) {
          let dr = rgba[rowOffset] - bgR;
          if (dr < 0) dr = -dr;
          let dg = rgba[rowOffset + 1] - bgG;
          if (dg < 0) dg = -dg;
          let db = rgba[rowOffset + 2] - bgB;
          if (db < 0) db = -db;

          if (dr + dg + db > thresholdSum3) {
            activePixelCount++;
            cellActiveCounts[rowBaseCell + xToCol[x]]++;
            rowHasActive = true;
            if (x < minX) minX = x;
            if (x > maxX) maxX = x;
          }
        }
        rowOffset += 4;
      }

      if (rowHasActive) {
        if (y < minY) minY = y;
        if (y > maxY) maxY = y;
      }
    }
  }

  let occupiedCellCount = 0;
  for (let i = 0; i < totalCells; i++) {
    const cellTotal = cellTotalCounts[i];
    if (cellTotal > 0 && cellActiveCounts[i] / cellTotal >= cellMinFillRatio) {
      occupiedCellCount++;
    }
  }

  const totalPixelCount = width * height;
  const rawActivePixelRatio = totalPixelCount > 0 ? activePixelCount / totalPixelCount : 0;
  const occupancyRatio = totalCells > 0 ? occupiedCellCount / totalCells : 0;
  const occupancyPercent = +(occupancyRatio * 100).toFixed(2);
  const boundingBoxCoverageRatio =
    maxX >= minX && maxY >= minY
      ? ((maxX - minX + 1) * (maxY - minY + 1)) / totalPixelCount
      : 0;

  const violated = occupancyRatio < minFullnessRatio;
  const roundedPct = Math.round(occupancyRatio * 100);
  const evaluationTimeMs = +(nowMs() - t0).toFixed(4);

  return {
    ruleId: 'HB12',
    frameIndex,
    width,
    height,
    violated,
    severity: violated ? 'WARNING' : 'PASS',
    hudIndicatorColor: violated ? 'YELLOW' : 'GREEN',
    message: violated
      ? `HB12 违规：画面充实度过低（${roundedPct}%），违反 Bento 栅格平衡准则`
      : `HB12 合规：画面充实度达标（${roundedPct}% >= ${Math.round(minFullnessRatio * 100)}%）`,
    occupancyRatio: +occupancyRatio.toFixed(6),
    occupancyPercent,
    minFullnessRatio,
    rawActivePixelRatio: +rawActivePixelRatio.toFixed(6),
    activePixelCount,
    totalPixelCount,
    occupiedCellCount,
    totalCellCount: totalCells,
    boundingBoxCoverageRatio: +boundingBoxCoverageRatio.toFixed(6),
    estimatedBackgroundRgb: bg,
    evaluationTimeMs
  };
}

/**
 * Evaluates HB12 spatial geometric occupancy across a multi-frame scene window
 * (e.g. frames 180~240) and produces a timeline yellow warning band if mean occupancy < 70%.
 */
export function evaluateHB12WindowFullness(
  frames: ReadonlyArray<{ frameIndex: number; rgba: Uint8ClampedArray }>,
  width: number,
  height: number,
  options: Omit<HB12EvaluationOptions, 'frameIndex'> = {}
): HB12WindowFullnessResult {
  const t0 = nowMs();
  if (!frames || frames.length === 0) {
    throw new Error('[HB12] Window evaluation requires at least 1 frame');
  }

  const minFullnessRatio = options.minFullnessRatio ?? 0.7;
  let sumOccupancy = 0;
  let minOccupancy = 1;
  let maxOccupancy = 0;
  let violatingFrameCount = 0;

  let startFrame = frames[0].frameIndex;
  let endFrame = frames[0].frameIndex;

  for (const item of frames) {
    if (item.frameIndex < startFrame) startFrame = item.frameIndex;
    if (item.frameIndex > endFrame) endFrame = item.frameIndex;
    const res = evaluateHB12FrameFullness(item.rgba, width, height, {
      ...options,
      frameIndex: item.frameIndex
    });
    sumOccupancy += res.occupancyRatio;
    if (res.occupancyRatio < minOccupancy) minOccupancy = res.occupancyRatio;
    if (res.occupancyRatio > maxOccupancy) maxOccupancy = res.occupancyRatio;
    if (res.violated) violatingFrameCount++;
  }

  const meanOccupancyRatio = sumOccupancy / frames.length;
  const meanOccupancyPercent = +(meanOccupancyRatio * 100).toFixed(2);
  const violated = meanOccupancyRatio < minFullnessRatio;
  const roundedPct = Math.round(meanOccupancyRatio * 100);
  const message = violated
    ? `HB12 违规：画面充实度过低（${roundedPct}%），违反 Bento 栅格平衡准则`
    : `HB12 合规：窗口平均充实度达标（${roundedPct}% >= ${Math.round(minFullnessRatio * 100)}%）`;

  const evaluationTimeMs = +(nowMs() - t0).toFixed(4);

  return {
    ruleId: 'HB12',
    startFrame,
    endFrame,
    frameCount: frames.length,
    violated,
    severity: violated ? 'WARNING' : 'PASS',
    hudIndicatorColor: violated ? 'YELLOW' : 'GREEN',
    message,
    meanOccupancyRatio: +meanOccupancyRatio.toFixed(6),
    meanOccupancyPercent,
    minOccupancyRatio: +minOccupancy.toFixed(6),
    maxOccupancyRatio: +maxOccupancy.toFixed(6),
    minFullnessRatio,
    violatingFrameCount,
    warningBand: {
      startFrame,
      endFrame,
      color: violated ? 'YELLOW' : 'NONE',
      label: message
    },
    evaluationTimeMs
  };
}

// ============================================================================
// HB18 (TC-HUD-03): 30-Consecutive-Frame Static Dead-Hold Intercept
// ============================================================================

export interface FrameDeltaMetric {
  fromFrame: number;
  toFrame: number;
  meanAbsDiff: number;
  changedPixelCount: number;
  changedPixelRatio: number;
  hashIdentical: boolean;
  isStaticTransition: boolean;
}

export interface StaticDeadHoldWindow {
  startFrame: number;
  endFrame: number;
  consecutiveStaticFrames: number;
  maxTransitionDiff: number;
}

export interface HB18Options {
  /** Maximum allowed consecutive static frames before triggering HB18 (PRD §8.6: 30). */
  maxAllowedStaticFrames?: number;
  /**
   * Mean absolute per-channel diff threshold below which a transition is treated as static.
   * Default: 0 (strict pixel-exact identity across both RGB and alpha channels: changedPixelCount === 0).
   * Pass > 0 only when evaluating lossy/noisy decoded video frames.
   */
  staticDiffThreshold?: number;
}

export interface HB18EvaluationResult {
  ruleId: 'HB18';
  totalFramesEvaluated: number;
  violated: boolean;
  severity: AlertSeverity;
  hudIndicatorColor: HudIndicatorColor;
  exportLocked: boolean;
  exitCode: number;
  exitCodeName: 'OK' | typeof EXIT_CODE_HB18_SYMBOL;
  maxConsecutiveStaticFrames: number;
  thresholdStaticFrames: number;
  deadHoldWindows: StaticDeadHoldWindow[];
  meanFrameDelta: number;
  remediationGuidance: string;
  evaluationTimeMs: number;
}

/**
 * Deterministic 64-bit (2x32-bit) FNV-1a content hash over an RGBA buffer.
 * Computed directly over the real pixel bytes.
 */
export function computeRgbaFrameHash(rgba: Uint8ClampedArray): string {
  let h1 = 0x811c9dc5;
  let h2 = 0x9e3779b9;

  if (IS_LITTLE_ENDIAN && (rgba.byteOffset & 3) === 0 && (rgba.byteLength & 3) === 0) {
    const u32 = new Uint32Array(rgba.buffer, rgba.byteOffset, rgba.byteLength >>> 2);
    for (let i = 0; i < u32.length; i++) {
      const v = u32[i];
      h1 ^= v;
      h1 = Math.imul(h1, 0x01000193);
      h2 ^= v + ((i & 0xffff) << 16);
      h2 = Math.imul(h2, 0x85ebca6b);
    }
  } else {
    for (let i = 0; i < rgba.length; i++) {
      const b = rgba[i];
      h1 ^= b;
      h1 = Math.imul(h1, 0x01000193);
      h2 ^= b + (i & 0xff);
      h2 = Math.imul(h2, 0x85ebca6b);
    }
  }

  return (h1 >>> 0).toString(16).padStart(8, '0') + (h2 >>> 0).toString(16).padStart(8, '0');
}

/**
 * Computes exact pixel-to-pixel mean absolute RGB difference between two RGBA frames.
 */
export function computeConsecutiveFrameDelta(
  prevRgba: Uint8ClampedArray,
  currRgba: Uint8ClampedArray,
  width: number,
  height: number
): { meanAbsDiff: number; changedPixelCount: number; changedPixelRatio: number } {
  validateRgbaBuffer(prevRgba, width, height, 'HB18-PREV');
  validateRgbaBuffer(currRgba, width, height, 'HB18-CURR');

  const totalPixels = width * height;
  let sumDiff3 = 0;
  let changedPixelCount = 0;

  const canUseU32 =
    IS_LITTLE_ENDIAN &&
    (prevRgba.byteOffset & 3) === 0 &&
    (currRgba.byteOffset & 3) === 0;

  if (canUseU32) {
    const prev32 = new Uint32Array(prevRgba.buffer, prevRgba.byteOffset, totalPixels);
    const curr32 = new Uint32Array(currRgba.buffer, currRgba.byteOffset, totalPixels);

    for (let i = 0; i < totalPixels; i++) {
      const p = prev32[i];
      const c = curr32[i];
      if (p === c) continue;

      let dr = (p & 0xff) - (c & 0xff);
      if (dr < 0) dr = -dr;
      let dg = ((p >>> 8) & 0xff) - ((c >>> 8) & 0xff);
      if (dg < 0) dg = -dg;
      let db = ((p >>> 16) & 0xff) - ((c >>> 16) & 0xff);
      if (db < 0) db = -db;

      const d3 = dr + dg + db;
      if (d3 > 0) {
        sumDiff3 += d3;
        changedPixelCount++;
      } else if (((p >>> 24) & 0xff) !== ((c >>> 24) & 0xff)) {
        changedPixelCount++;
      }
    }
  } else {
    const len = totalPixels * 4;
    for (let o = 0; o < len; o += 4) {
      let dr = prevRgba[o] - currRgba[o];
      if (dr < 0) dr = -dr;
      let dg = prevRgba[o + 1] - currRgba[o + 1];
      if (dg < 0) dg = -dg;
      let db = prevRgba[o + 2] - currRgba[o + 2];
      if (db < 0) db = -db;

      const d3 = dr + dg + db;
      if (d3 > 0) {
        sumDiff3 += d3;
        changedPixelCount++;
      } else if (prevRgba[o + 3] !== currRgba[o + 3]) {
        changedPixelCount++;
      }
    }
  }

  return {
    meanAbsDiff: totalPixels > 0 ? sumDiff3 / (3 * totalPixels) : 0,
    changedPixelCount,
    changedPixelRatio: totalPixels > 0 ? changedPixelCount / totalPixels : 0
  };
}

/**
 * Stateful streaming monitor for HB18 30-consecutive-frame static dead-hold detection.
 * Avoids holding all video frames in RAM by retaining only the previous frame buffer.
 *
 * Frame-run counting contract:
 *  - A run of N identical consecutive frames [F_a .. F_{a+N-1}] has consecutiveStaticFrames = N.
 *  - 29 identical consecutive frames -> maxConsecutiveStaticFrames = 29 (< 30) -> PASS.
 *  - 30 identical consecutive frames -> maxConsecutiveStaticFrames = 30 (>= 30) -> VIOLATION.
 *  - 60 identical consecutive frames -> maxConsecutiveStaticFrames = 60 (>= 30) -> VIOLATION.
 */
export class HB18StaticHoldMonitor {
  private readonly thresholdStaticFrames: number;
  private readonly staticDiffThreshold: number;
  private prevRgba: Uint8ClampedArray | null = null;
  private prevHash: string | null = null;
  private prevFrameIndex = -1;
  private width = 0;
  private height = 0;

  private totalFrames = 0;
  private currentStaticRun = 0;
  private currentRunStartFrame = -1;
  private currentRunMaxDiff = 0;
  private maxConsecutiveStaticFrames = 0;
  private sumTransitionDiff = 0;
  private transitionCount = 0;
  private deadHoldWindows: StaticDeadHoldWindow[] = [];
  private activeWindowIndex = -1;
  private startedAtMs = 0;

  constructor(options: HB18Options = {}) {
    this.thresholdStaticFrames = options.maxAllowedStaticFrames ?? 30;
    this.staticDiffThreshold = options.staticDiffThreshold ?? 0;
    if (!Number.isInteger(this.thresholdStaticFrames) || this.thresholdStaticFrames < 2) {
      throw new Error(`[HB18] Invalid maxAllowedStaticFrames: ${this.thresholdStaticFrames}`);
    }
    if (!Number.isFinite(this.staticDiffThreshold) || this.staticDiffThreshold < 0) {
      throw new Error(`[HB18] Invalid staticDiffThreshold: ${this.staticDiffThreshold}`);
    }
  }

  public reset(): void {
    this.prevRgba = null;
    this.prevHash = null;
    this.prevFrameIndex = -1;
    this.width = 0;
    this.height = 0;
    this.totalFrames = 0;
    this.currentStaticRun = 0;
    this.currentRunStartFrame = -1;
    this.currentRunMaxDiff = 0;
    this.maxConsecutiveStaticFrames = 0;
    this.sumTransitionDiff = 0;
    this.transitionCount = 0;
    this.deadHoldWindows = [];
    this.activeWindowIndex = -1;
    this.startedAtMs = 0;
  }

  /**
   * Pushes a real RGBA frame into the monitor and returns the transition metric
   * against the previous frame (or null on the very first frame).
   */
  public pushFrame(
    frameIndex: number,
    rgba: Uint8ClampedArray,
    width: number,
    height: number
  ): FrameDeltaMetric | null {
    validateRgbaBuffer(rgba, width, height, 'HB18');
    if (this.totalFrames === 0) {
      this.startedAtMs = nowMs();
      this.width = width;
      this.height = height;
    } else if (width !== this.width || height !== this.height) {
      throw new Error(
        `[HB18] Frame dimensions changed mid-stream: expected ${this.width}x${this.height}, got ${width}x${height}`
      );
    }

    const currHash = computeRgbaFrameHash(rgba);
    this.totalFrames++;

    if (this.prevRgba === null) {
      // Copy buffer so caller can safely reuse/mutate their scratch buffer across frames
      this.prevRgba = new Uint8ClampedArray(rgba);
      this.prevHash = currHash;
      this.prevFrameIndex = frameIndex;
      this.currentStaticRun = 1;
      this.currentRunStartFrame = frameIndex;
      this.currentRunMaxDiff = 0;
      this.maxConsecutiveStaticFrames = 1;
      return null;
    }

    const hashIdentical = currHash === this.prevHash;
    const delta = computeConsecutiveFrameDelta(this.prevRgba, rgba, width, height);
    const isStaticTransition =
      this.staticDiffThreshold === 0
        ? delta.changedPixelCount === 0
        : delta.meanAbsDiff <= this.staticDiffThreshold;

    this.sumTransitionDiff += delta.meanAbsDiff;
    this.transitionCount++;

    if (isStaticTransition) {
      this.currentStaticRun++;
      if (delta.meanAbsDiff > this.currentRunMaxDiff) {
        this.currentRunMaxDiff = delta.meanAbsDiff;
      }
      if (this.currentStaticRun > this.maxConsecutiveStaticFrames) {
        this.maxConsecutiveStaticFrames = this.currentStaticRun;
      }
      if (this.currentStaticRun >= this.thresholdStaticFrames) {
        if (this.activeWindowIndex === -1) {
          this.deadHoldWindows.push({
            startFrame: this.currentRunStartFrame,
            endFrame: frameIndex,
            consecutiveStaticFrames: this.currentStaticRun,
            maxTransitionDiff: +this.currentRunMaxDiff.toFixed(6)
          });
          this.activeWindowIndex = this.deadHoldWindows.length - 1;
        } else {
          const win = this.deadHoldWindows[this.activeWindowIndex];
          win.endFrame = frameIndex;
          win.consecutiveStaticFrames = this.currentStaticRun;
          win.maxTransitionDiff = +this.currentRunMaxDiff.toFixed(6);
        }
      }
    } else {
      this.currentStaticRun = 1;
      this.currentRunStartFrame = frameIndex;
      this.currentRunMaxDiff = 0;
      this.activeWindowIndex = -1;
    }

    const metric: FrameDeltaMetric = {
      fromFrame: this.prevFrameIndex,
      toFrame: frameIndex,
      meanAbsDiff: +delta.meanAbsDiff.toFixed(6),
      changedPixelCount: delta.changedPixelCount,
      changedPixelRatio: +delta.changedPixelRatio.toFixed(6),
      hashIdentical,
      isStaticTransition
    };

    this.prevRgba.set(rgba);
    this.prevHash = currHash;
    this.prevFrameIndex = frameIndex;

    return metric;
  }

  public getResult(): HB18EvaluationResult {
    const violated = this.deadHoldWindows.length > 0;
    const evaluationTimeMs = this.startedAtMs > 0 ? +(nowMs() - this.startedAtMs).toFixed(4) : 0;
    const meanFrameDelta =
      this.transitionCount > 0 ? +(this.sumTransitionDiff / this.transitionCount).toFixed(6) : 0;

    return {
      ruleId: 'HB18',
      totalFramesEvaluated: this.totalFrames,
      violated,
      severity: violated ? 'BLOCKER' : 'PASS',
      hudIndicatorColor: violated ? 'RED' : 'GREEN',
      exportLocked: violated,
      exitCode: violated ? EXIT_CODE_HB18_LIVING_HOLD_VIOLATION : EXIT_CODE_OK,
      exitCodeName: violated ? EXIT_CODE_HB18_SYMBOL : 'OK',
      maxConsecutiveStaticFrames: this.maxConsecutiveStaticFrames,
      thresholdStaticFrames: this.thresholdStaticFrames,
      deadHoldWindows: this.deadHoldWindows.map((w) => ({ ...w })),
      meanFrameDelta,
      remediationGuidance: violated
        ? `检测到 ${this.maxConsecutiveStaticFrames} 帧死滞驻留，必须施加 0.3~1.0 px/frame 鲜活漂移或摄像机景深缓慢推进`
        : 'HB18 合规：全片维持鲜活微动，无连续 30 帧静态假死驻留',
      evaluationTimeMs
    };
  }
}

/**
 * Convenience batch evaluator for HB18 over an array of RGBA frames.
 */
export function evaluateHB18StaticHold(
  frames: ReadonlyArray<{ frameIndex: number; rgba: Uint8ClampedArray }>,
  width: number,
  height: number,
  options: HB18Options = {}
): HB18EvaluationResult {
  const monitor = new HB18StaticHoldMonitor(options);
  for (const frame of frames) {
    monitor.pushFrame(frame.frameIndex, frame.rgba, width, height);
  }
  return monitor.getResult();
}

// ============================================================================
// Unified Industrial Motion Gate HUD Snapshot Aggregator (PRD §5.1.2 & §8.6)
// ============================================================================

export interface MotionGateAlert {
  ruleId: HardBanRuleId;
  severity: Exclude<AlertSeverity, 'PASS'>;
  hudIndicatorColor: Exclude<HudIndicatorColor, 'GREEN'>;
  message: string;
  exportLocked: boolean;
}

export interface MotionGateHudSnapshot {
  evaluatedAtFrame: number;
  exportLocked: boolean;
  preflightExitCode: number;
  preflightExitCodeName: string;
  alerts: MotionGateAlert[];
  hb17?: HB17EvaluationResult;
  hb12?: HB12FrameFullnessResult | HB12WindowFullnessResult;
  hb18?: HB18EvaluationResult;
}

export function buildMotionGateHudSnapshot(params: {
  evaluatedAtFrame: number;
  hb17?: HB17EvaluationResult;
  hb12?: HB12FrameFullnessResult | HB12WindowFullnessResult;
  hb18?: HB18EvaluationResult;
}): MotionGateHudSnapshot {
  const alerts: MotionGateAlert[] = [];
  let exportLocked = false;
  let preflightExitCode = EXIT_CODE_OK;
  let preflightExitCodeName = 'OK';

  if (params.hb17?.violated) {
    exportLocked = true;
    preflightExitCode = EXIT_CODE_HB17_SPRING_OVERSHOOT;
    preflightExitCodeName = 'EXIT_CODE_HB17_SPRING_OVERSHOOT';
    alerts.push({
      ruleId: 'HB17',
      severity: 'BLOCKER',
      hudIndicatorColor: 'RED',
      message: params.hb17.message,
      exportLocked: true
    });
  }

  if (params.hb12?.violated) {
    alerts.push({
      ruleId: 'HB12',
      severity: 'WARNING',
      hudIndicatorColor: 'YELLOW',
      message: params.hb12.message,
      exportLocked: false
    });
  }

  if (params.hb18?.violated) {
    exportLocked = true;
    preflightExitCode = EXIT_CODE_HB18_LIVING_HOLD_VIOLATION;
    preflightExitCodeName = EXIT_CODE_HB18_SYMBOL;
    alerts.push({
      ruleId: 'HB18',
      severity: 'BLOCKER',
      hudIndicatorColor: 'RED',
      message: params.hb18.remediationGuidance,
      exportLocked: true
    });
  }

  return {
    evaluatedAtFrame: params.evaluatedAtFrame,
    exportLocked,
    preflightExitCode,
    preflightExitCodeName,
    alerts,
    hb17: params.hb17,
    hb12: params.hb12,
    hb18: params.hb18
  };
}
