import React, { useMemo } from 'react';
import { Activity, AlertTriangle, CheckCircle2 } from '../icons';
import {
  simulateSpringTrajectory,
  type HB12FrameFullnessResult,
  type HB17EvaluationResult,
  type HB18EvaluationResult,
  type MotionGateHudSnapshot,
} from '../../hud/motionGateTelemetry';
import type {
  EarshotTelemetryMetrics,
  SpringTelemetryParams,
} from '../../hooks/useStudioTelemetry';

export type StudioLocale = 'zh' | 'en';

export interface AntiSlopHudPanelProps {
  hudSnapshot: MotionGateHudSnapshot;
  hb17: HB17EvaluationResult;
  hb12: HB12FrameFullnessResult;
  hb18: HB18EvaluationResult;
  exportLocked: boolean;
  dampingSuggestion: number;
  springParams: SpringTelemetryParams;
  onApplyDampingFix: () => void;
  onChangeSpringParams?: (next: Partial<SpringTelemetryParams>) => void;
  earshotMetrics?: EarshotTelemetryMetrics;
  locale?: StudioLocale;
  embedded?: boolean;
  className?: string;
}

const HB12_MIN_PERCENT = 70;
const HB12_MAX_PERCENT = 80;

const CURVE_WIDTH = 240;
const CURVE_HEIGHT = 68;
const CURVE_PAD_X = 8;
const CURVE_PAD_TOP = 10;
const CURVE_PAD_BOTTOM = 10;

interface SpringCurveGeometry {
  polylinePoints: string;
  areaPath: string;
  targetY: number;
  thresholdY: number;
  peakPoint: { x: number; y: number } | null;
  zeta: number;
}

function buildSpringCurveGeometry(
  springParams: SpringTelemetryParams,
  overshootThresholdPx: number
): SpringCurveGeometry {
  const fromPx = springParams.fromPx ?? 0;
  const targetPx = springParams.targetPx;
  const span = Math.max(1, Math.abs(targetPx - fromPx));
  const safeDamping = Math.max(0.5, springParams.damping);
  const safeStiffness = Math.max(10, springParams.stiffness);
  const safeMass = Math.max(0.1, springParams.mass);

  const zeta = safeDamping / (2 * Math.sqrt(safeStiffness * safeMass));

  let positions: number[] = [];
  try {
    const samples = simulateSpringTrajectory({
      fromPx,
      toPx: targetPx,
      fps: 60,
      durationFrames: 90,
      spring: {
        damping: safeDamping,
        stiffness: safeStiffness,
        mass: safeMass,
      },
    });
    positions = samples.map((s) => s.positionPx);
  } catch {
    positions = [fromPx, targetPx];
  }

  const normalized = positions.map((p) => (p - fromPx) / (targetPx - fromPx || 1));
  const maxNorm = Math.max(1.22, ...normalized, 1 + overshootThresholdPx / span + 0.08);
  const minNorm = Math.min(-0.08, ...normalized);
  const valueRange = Math.max(0.2, maxNorm - minNorm);

  const plotW = CURVE_WIDTH - CURVE_PAD_X * 2;
  const plotH = CURVE_HEIGHT - CURVE_PAD_TOP - CURVE_PAD_BOTTOM;

  const toX = (idx: number) =>
    CURVE_PAD_X + (idx / Math.max(1, normalized.length - 1)) * plotW;
  const toY = (val: number) =>
    CURVE_PAD_TOP + ((maxNorm - val) / valueRange) * plotH;

  const coords = normalized.map((val, idx) => ({
    x: toX(idx),
    y: toY(val),
    val,
  }));

  const polylinePoints = coords
    .map((pt) => `${pt.x.toFixed(1)},${pt.y.toFixed(1)}`)
    .join(' ');

  const baselineY = toY(0);
  const areaPath =
    coords.length > 1
      ? `M ${coords[0].x.toFixed(1)},${baselineY.toFixed(1)} ` +
        coords.map((pt) => `L ${pt.x.toFixed(1)},${pt.y.toFixed(1)}`).join(' ') +
        ` L ${coords[coords.length - 1].x.toFixed(1)},${baselineY.toFixed(1)} Z`
      : '';

  let peakPoint: { x: number; y: number } | null = null;
  let maxExcess = 0;
  for (const pt of coords) {
    if (pt.val > 1 && pt.val - 1 > maxExcess) {
      maxExcess = pt.val - 1;
      peakPoint = { x: pt.x, y: pt.y };
    }
  }

  return {
    polylinePoints,
    areaPath,
    targetY: toY(1),
    thresholdY: toY(1 + overshootThresholdPx / span),
    peakPoint,
    zeta,
  };
}

const COPY = {
  zh: {
    title: '反套路门禁',
    subtitle: 'Anti-Slop Gate',
    exportGate: '导出门禁',
    framePrefix: '当前帧',
    hb17Name: '弹簧超调',
    peakOvershoot: '峰值超调',
    reversalsLimit: '反转 / 阈值',
    responseCurve: '阻尼响应曲线',
    dampingLabel: '阻尼 c',
    stiffnessLabel: '刚度 k',
    applyFix: (c: number) => `一键修复阻尼 (c = ${c})`,
    hb12Name: '画面饱满度',
    bentoOccupancy: 'Bento 占空比',
    cellsLabel: '网格',
    targetBand: '目标 70%–80%',
    hb18Name: '动态保活',
    consecutiveStatic: '连续静止帧',
    meanDelta: '帧均差 Δ',
    limitPrefix: '上限',
    integratedLoudness: '集成响度',
    targetLufs: '目标',
    sidechainPump: 'HB19 侧链泵浦',
  },
  en: {
    title: 'Anti-Slop Gate',
    subtitle: 'Live Telemetry',
    exportGate: 'Export Gate',
    framePrefix: 'Frame',
    hb17Name: 'Spring Overshoot',
    peakOvershoot: 'Peak Overshoot',
    reversalsLimit: 'Reversals / Limit',
    responseCurve: 'Spring Response',
    dampingLabel: 'Damping c',
    stiffnessLabel: 'Stiffness k',
    applyFix: (c: number) => `Apply Damping Fix (c = ${c})`,
    hb12Name: 'Visual Fullness',
    bentoOccupancy: 'Bento Occupancy',
    cellsLabel: 'Cells',
    targetBand: 'Target 70%–80%',
    hb18Name: 'Living Hold',
    consecutiveStatic: 'Consecutive Static',
    meanDelta: 'Mean Δ',
    limitPrefix: 'Limit',
    integratedLoudness: 'Integrated Loudness',
    targetLufs: 'Target',
    sidechainPump: 'HB19 Sidechain Pump',
  },
} as const;

export const AntiSlopHudPanel: React.FC<AntiSlopHudPanelProps> = ({
  hudSnapshot,
  hb17,
  hb12,
  hb18,
  exportLocked,
  dampingSuggestion,
  springParams,
  onApplyDampingFix,
  onChangeSpringParams,
  earshotMetrics,
  locale = 'zh',
  embedded = false,
  className = '',
}) => {
  const t = COPY[locale];

  const hb12TooSparse = hb12.violated || hb12.occupancyPercent < HB12_MIN_PERCENT;
  const hb12TooDense = hb12.occupancyPercent > HB12_MAX_PERCENT;
  const hb12Warning = hb12TooSparse || hb12TooDense;

  const blockerCount = (hb17.violated ? 1 : 0) + (hb18.violated ? 1 : 0);
  const warningCount = hb12Warning ? 1 : 0;

  const overallBadgeStyle: React.CSSProperties =
    blockerCount > 0
      ? {
          backgroundColor: 'rgba(255, 69, 58, 0.14)',
          color: '#FF453A',
          borderColor: 'rgba(255, 69, 58, 0.35)',
        }
      : warningCount > 0
        ? {
            backgroundColor: 'rgba(255, 214, 10, 0.14)',
            color: '#FFD60A',
            borderColor: 'rgba(255, 214, 10, 0.35)',
          }
        : {
            backgroundColor: 'rgba(48, 209, 88, 0.14)',
            color: '#30D158',
            borderColor: 'rgba(48, 209, 88, 0.32)',
          };

  const overallBadgeText =
    blockerCount > 0
      ? `${blockerCount} BLOCKER`
      : warningCount > 0
        ? `${warningCount} WARNING`
        : 'ALL GATES PASS';

  const clampedFullnessPct = Math.max(0, Math.min(100, hb12.occupancyPercent));
  const staticHoldPct = Math.max(
    0,
    Math.min(100, (hb18.maxConsecutiveStaticFrames / Math.max(1, hb18.thresholdStaticFrames)) * 100)
  );

  const lufsDelta = earshotMetrics
    ? Math.abs(earshotMetrics.integratedLufs - earshotMetrics.targetLufs)
    : 0;
  const lufsInSpec = earshotMetrics ? lufsDelta <= 0.5 : true;

  const curve = useMemo(
    () => buildSpringCurveGeometry(springParams, hb17.overshootThresholdPx),
    [springParams, hb17.overshootThresholdPx]
  );

  const curveAccent = hb17.violated ? '#FF453A' : '#30D158';
  const curveGradId = hb17.violated ? 'vac-hb17-grad-red' : 'vac-hb17-grad-green';

  const cardSurfaceStyle: React.CSSProperties = {
    backgroundColor: 'var(--vac-bg-elevated, #1C1F26)',
    borderColor: 'var(--vac-border-hairline, rgba(255, 255, 255, 0.08))',
  };

  const insetSurfaceStyle: React.CSSProperties = {
    backgroundColor: 'var(--vac-bg-surface, #14161B)',
    borderColor: 'var(--vac-border-hairline, rgba(255, 255, 255, 0.08))',
  };

  const rootLayoutClass = embedded
    ? 'w-full h-full flex flex-col min-h-0'
    : 'w-72 border-l flex flex-col shrink-0';

  return (
    <aside
      data-testid="anti-slop-hud-panel"
      style={{
        backgroundColor: 'var(--vac-bg-surface, #14161B)',
        borderColor: 'var(--vac-border-hairline, rgba(255, 255, 255, 0.08))',
      }}
      className={`${rootLayoutClass} ${className}`.trim()}
    >
      {/* Header */}
      <div
        style={{ borderColor: 'var(--vac-border-hairline, rgba(255, 255, 255, 0.08))' }}
        className="px-3.5 py-2.5 border-b flex items-center justify-between gap-2 shrink-0"
      >
        <div className="flex items-center space-x-2 min-w-0">
          <Activity
            className="w-3.5 h-3.5 shrink-0"
            style={{
              color:
                blockerCount > 0 ? '#FF453A' : warningCount > 0 ? '#FFD60A' : '#30D158',
            }}
          />
          <div className="min-w-0">
            <div className="text-[12px] font-semibold tracking-tight text-white/95 truncate">
              {t.title}
            </div>
            <div className="text-[10px] text-white/45 truncate leading-tight">
              {t.subtitle}
            </div>
          </div>
        </div>
        <span
          style={overallBadgeStyle}
          className="text-[10px] font-mono font-semibold tabular-nums px-2 py-0.5 rounded-full border shrink-0"
        >
          {overallBadgeText}
        </span>
      </div>

      <div className="flex-1 overflow-y-auto p-3 space-y-2.5 text-xs">
        {/* Export Gate Status */}
        <div
          data-testid="hud-export-lock"
          data-export-locked={exportLocked ? 'true' : 'false'}
          style={{
            backgroundColor: exportLocked
              ? 'rgba(255, 69, 58, 0.10)'
              : 'rgba(48, 209, 88, 0.08)',
            borderColor: exportLocked
              ? 'rgba(255, 69, 58, 0.35)'
              : 'rgba(48, 209, 88, 0.28)',
          }}
          className="p-3 rounded-xl border space-y-1.5 transition-colors backdrop-blur-md"
        >
          <div className="flex items-center justify-between">
            <span className="text-[11px] font-semibold tracking-tight text-white/90">
              {t.exportGate}
            </span>
            <span
              style={
                exportLocked
                  ? {
                      backgroundColor: 'rgba(255, 69, 58, 0.18)',
                      color: '#FF453A',
                      borderColor: 'rgba(255, 69, 58, 0.42)',
                    }
                  : {
                      backgroundColor: 'rgba(48, 209, 88, 0.16)',
                      color: '#30D158',
                      borderColor: 'rgba(48, 209, 88, 0.36)',
                    }
              }
              className="font-mono text-[10px] font-bold tabular-nums px-2 py-0.5 rounded-full border"
            >
              {exportLocked ? 'LOCKED' : 'CLEAR'}
            </span>
          </div>
          <div className="flex items-center justify-between text-[10px] font-mono tabular-nums text-white/50">
            <span>
              {t.framePrefix} F{hudSnapshot.evaluatedAtFrame}
            </span>
            <span style={{ color: exportLocked ? '#FF453A' : '#30D158' }}>
              {hudSnapshot.preflightExitCodeName}
            </span>
          </div>
        </div>

        {/* HB17: Spring Overshoot */}
        <div
          data-testid="hud-hb17-status"
          data-severity={hb17.severity}
          data-indicator-color={hb17.hudIndicatorColor}
          style={
            hb17.violated
              ? {
                  backgroundColor: 'rgba(255, 69, 58, 0.09)',
                  borderColor: 'rgba(255, 69, 58, 0.36)',
                }
              : cardSurfaceStyle
          }
          className="p-3 rounded-xl border space-y-2.5 transition-colors backdrop-blur-md"
        >
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center space-x-1.5 min-w-0">
              {hb17.violated ? (
                <AlertTriangle className="w-3.5 h-3.5 shrink-0" style={{ color: '#FF453A' }} />
              ) : (
                <CheckCircle2 className="w-3.5 h-3.5 shrink-0" style={{ color: '#30D158' }} />
              )}
              <span className="font-mono font-semibold text-white/95">HB17</span>
              <span className="text-white/55 text-[11px] truncate">{t.hb17Name}</span>
            </div>
            <span
              style={
                hb17.violated
                  ? {
                      backgroundColor: 'rgba(255, 69, 58, 0.18)',
                      color: '#FF453A',
                      borderColor: 'rgba(255, 69, 58, 0.42)',
                    }
                  : {
                      backgroundColor: 'rgba(48, 209, 88, 0.15)',
                      color: '#30D158',
                      borderColor: 'rgba(48, 209, 88, 0.34)',
                    }
              }
              className="text-[10px] font-mono font-bold tabular-nums px-2 py-0.5 rounded-full border shrink-0"
            >
              {hb17.violated ? 'RED · BLOCKER' : 'PASS'}
            </span>
          </div>

          {/* Live Inline SVG Spring Response Curve */}
          <div
            style={insetSurfaceStyle}
            className="rounded-lg border p-2 space-y-1"
          >
            <div className="flex items-center justify-between text-[10px] font-mono tabular-nums text-white/50">
              <span>{t.responseCurve}</span>
              <span>
                ζ = {curve.zeta.toFixed(2)} · {hb17.evaluationTimeMs.toFixed(2)}ms
              </span>
            </div>
            <svg
              data-testid="hud-hb17-spring-curve"
              viewBox={`0 0 ${CURVE_WIDTH} ${CURVE_HEIGHT}`}
              className="w-full h-[64px] block overflow-visible"
              role="img"
              aria-label="HB17 spring response curve"
            >
              <defs>
                <linearGradient id={curveGradId} x1="0" y1="0" x2="0" y2="1">
                  <stop offset="0%" stopColor={curveAccent} stopOpacity="0.28" />
                  <stop offset="100%" stopColor={curveAccent} stopOpacity="0.01" />
                </linearGradient>
              </defs>

              {/* Overshoot threshold danger band */}
              {hb17.violated && (
                <rect
                  x={CURVE_PAD_X}
                  y={0}
                  width={CURVE_WIDTH - CURVE_PAD_X * 2}
                  height={Math.max(0, curve.thresholdY)}
                  fill="rgba(255, 69, 58, 0.08)"
                />
              )}

              {/* Subtle grid line at target (1.0) */}
              <line
                x1={CURVE_PAD_X}
                y1={curve.targetY}
                x2={CURVE_WIDTH - CURVE_PAD_X}
                y2={curve.targetY}
                stroke="rgba(255, 255, 255, 0.22)"
                strokeWidth="1"
                strokeDasharray="3 3"
              />

              {/* Area fill under curve */}
              {curve.areaPath && (
                <path d={curve.areaPath} fill={`url(#${curveGradId})`} />
              )}

              {/* Analytical damped harmonic response polyline */}
              <polyline
                fill="none"
                stroke={curveAccent}
                strokeWidth="1.75"
                strokeLinecap="round"
                strokeLinejoin="round"
                points={curve.polylinePoints}
              />

              {/* Peak overshoot marker when violated */}
              {hb17.violated && curve.peakPoint && (
                <circle
                  cx={curve.peakPoint.x}
                  cy={curve.peakPoint.y}
                  r="3"
                  fill="#FF453A"
                  stroke="#14161B"
                  strokeWidth="1.25"
                />
              )}
            </svg>
          </div>

          <div className="grid grid-cols-2 gap-1.5 text-[10px] font-mono tabular-nums">
            <div style={insetSurfaceStyle} className="rounded-lg px-2.5 py-1.5 border">
              <div className="text-white/45 text-[9px]">{t.peakOvershoot}</div>
              <div
                style={{ color: hb17.violated ? '#FF453A' : '#30D158' }}
                className="font-bold text-[11px] mt-0.5"
              >
                {Number.isFinite(hb17.peakOvershootPx)
                  ? `${hb17.peakOvershootPx.toFixed(2)} px`
                  : 'NaN'}
              </div>
            </div>
            <div style={insetSurfaceStyle} className="rounded-lg px-2.5 py-1.5 border">
              <div className="text-white/45 text-[9px]">{t.reversalsLimit}</div>
              <div className="text-white/90 font-semibold text-[11px] mt-0.5">
                {hb17.velocityReversalCount} / ≤{hb17.overshootThresholdPx}px
              </div>
            </div>
          </div>

          {/* Interactive Damping / Stiffness Sliders (when callback supplied) */}
          {onChangeSpringParams ? (
            <div
              style={insetSurfaceStyle}
              className="rounded-lg px-2.5 py-2 border space-y-2"
            >
              <label className="block space-y-1">
                <div className="flex items-center justify-between text-[10px] font-mono tabular-nums">
                  <span className="text-white/55">{t.dampingLabel}</span>
                  <span className="text-white/90 font-semibold">{springParams.damping}</span>
                </div>
                <input
                  type="range"
                  data-testid="hud-damping-slider"
                  min={2}
                  max={60}
                  step={1}
                  value={springParams.damping}
                  onChange={(e) =>
                    onChangeSpringParams({ damping: Number(e.target.value) })
                  }
                  className="w-full h-1.5 rounded-full accent-[#0A84FF] cursor-pointer bg-white/10"
                />
              </label>
              <label className="block space-y-1">
                <div className="flex items-center justify-between text-[10px] font-mono tabular-nums">
                  <span className="text-white/55">{t.stiffnessLabel}</span>
                  <span className="text-white/90 font-semibold">{springParams.stiffness}</span>
                </div>
                <input
                  type="range"
                  data-testid="hud-stiffness-slider"
                  min={60}
                  max={400}
                  step={10}
                  value={springParams.stiffness}
                  onChange={(e) =>
                    onChangeSpringParams({ stiffness: Number(e.target.value) })
                  }
                  className="w-full h-1.5 rounded-full accent-[#0A84FF] cursor-pointer bg-white/10"
                />
              </label>
            </div>
          ) : (
            <div className="flex items-center justify-between text-[10px] font-mono tabular-nums text-white/45">
              <span>
                c={springParams.damping} k={springParams.stiffness} m={springParams.mass}
              </span>
              <span>{hb17.evaluationTimeMs.toFixed(2)}ms</span>
            </div>
          )}

          {hb17.violated && (
            <div className="space-y-1.5 pt-0.5">
              <div className="text-[10px] text-[#FF6961] leading-snug">{hb17.message}</div>
              <button
                type="button"
                data-testid="hud-damping-fix-btn"
                onClick={onApplyDampingFix}
                style={{ backgroundColor: '#FF453A' }}
                className="w-full py-1.5 px-2.5 rounded-lg hover:brightness-110 active:brightness-95 text-white font-mono tabular-nums text-[11px] font-semibold transition-all shadow-sm cursor-pointer"
              >
                {t.applyFix(dampingSuggestion)}
              </button>
            </div>
          )}
        </div>

        {/* HB12: Visual Fullness / Bento Occupancy */}
        <div
          data-testid="hud-hb12-status"
          data-severity={hb12Warning ? 'WARNING' : 'PASS'}
          data-indicator-color={hb12Warning ? 'YELLOW' : 'GREEN'}
          style={
            hb12Warning
              ? {
                  backgroundColor: 'rgba(255, 214, 10, 0.09)',
                  borderColor: 'rgba(255, 214, 10, 0.34)',
                }
              : cardSurfaceStyle
          }
          className="p-3 rounded-xl border space-y-2 transition-colors backdrop-blur-md"
        >
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center space-x-1.5 min-w-0">
              {hb12Warning ? (
                <AlertTriangle className="w-3.5 h-3.5 shrink-0" style={{ color: '#FFD60A' }} />
              ) : (
                <CheckCircle2 className="w-3.5 h-3.5 shrink-0" style={{ color: '#30D158' }} />
              )}
              <span className="font-mono font-semibold text-white/95">HB12</span>
              <span className="text-white/55 text-[11px] truncate">{t.hb12Name}</span>
            </div>
            <span
              style={
                hb12Warning
                  ? {
                      backgroundColor: 'rgba(255, 214, 10, 0.16)',
                      color: '#FFD60A',
                      borderColor: 'rgba(255, 214, 10, 0.36)',
                    }
                  : {
                      backgroundColor: 'rgba(48, 209, 88, 0.15)',
                      color: '#30D158',
                      borderColor: 'rgba(48, 209, 88, 0.34)',
                    }
              }
              className="text-[10px] font-mono font-bold tabular-nums px-2 py-0.5 rounded-full border shrink-0"
            >
              {hb12Warning ? 'YELLOW · WARNING' : 'PASS'}
            </span>
          </div>

          <div className="space-y-1.5">
            <div className="flex items-center justify-between text-[11px] font-mono tabular-nums">
              <span className="text-white/55">{t.bentoOccupancy}</span>
              <span
                style={{ color: hb12Warning ? '#FFD60A' : '#30D158' }}
                className="font-bold"
              >
                {hb12.occupancyPercent.toFixed(1)}%
              </span>
            </div>
            <div
              style={insetSurfaceStyle}
              className="relative w-full h-2 rounded-full overflow-hidden border"
            >
              <div
                className="h-full rounded-full transition-all duration-150"
                style={{
                  width: `${clampedFullnessPct}%`,
                  backgroundColor: hb12Warning ? '#FFD60A' : '#30D158',
                }}
              />
              {/* 70% and 80% target band guide ticks */}
              <div
                className="absolute top-0 bottom-0 w-px bg-white/45"
                style={{ left: `${HB12_MIN_PERCENT}%` }}
              />
              <div
                className="absolute top-0 bottom-0 w-px bg-white/45"
                style={{ left: `${HB12_MAX_PERCENT}%` }}
              />
            </div>
            <div className="flex justify-between text-[10px] font-mono tabular-nums text-white/45">
              <span>
                {t.cellsLabel}: {hb12.occupiedCellCount}/{hb12.totalCellCount}
              </span>
              <span>{t.targetBand}</span>
            </div>
          </div>

          {hb12Warning && (
            <div className="text-[10px] text-[#FFE066] leading-snug">
              {hb12TooDense
                ? locale === 'zh'
                  ? `HB12 警告：画面过密（${Math.round(hb12.occupancyPercent)}% > 80%），建议留白呼吸空间`
                  : `HB12 WARNING: Frame overcrowded (${Math.round(hb12.occupancyPercent)}% > 80%); add breathing space`
                : hb12.message}
            </div>
          )}
        </div>

        {/* HB18: Living Hold Static Dead-Hold Counter */}
        <div
          data-testid="hud-hb18-status"
          data-severity={hb18.severity}
          data-indicator-color={hb18.hudIndicatorColor}
          style={
            hb18.violated
              ? {
                  backgroundColor: 'rgba(255, 69, 58, 0.09)',
                  borderColor: 'rgba(255, 69, 58, 0.36)',
                }
              : cardSurfaceStyle
          }
          className="p-3 rounded-xl border space-y-2 transition-colors backdrop-blur-md"
        >
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center space-x-1.5 min-w-0">
              {hb18.violated ? (
                <AlertTriangle className="w-3.5 h-3.5 shrink-0" style={{ color: '#FF453A' }} />
              ) : (
                <CheckCircle2 className="w-3.5 h-3.5 shrink-0" style={{ color: '#30D158' }} />
              )}
              <span className="font-mono font-semibold text-white/95">HB18</span>
              <span className="text-white/55 text-[11px] truncate">{t.hb18Name}</span>
            </div>
            <span
              style={
                hb18.violated
                  ? {
                      backgroundColor: 'rgba(255, 69, 58, 0.18)',
                      color: '#FF453A',
                      borderColor: 'rgba(255, 69, 58, 0.42)',
                    }
                  : {
                      backgroundColor: 'rgba(48, 209, 88, 0.15)',
                      color: '#30D158',
                      borderColor: 'rgba(48, 209, 88, 0.34)',
                    }
              }
              className="text-[10px] font-mono font-bold tabular-nums px-2 py-0.5 rounded-full border shrink-0"
            >
              {hb18.violated ? 'RED · BLOCKER' : 'PASS'}
            </span>
          </div>

          <div className="space-y-1.5">
            <div className="flex items-center justify-between text-[11px] font-mono tabular-nums">
              <span className="text-white/55">{t.consecutiveStatic}</span>
              <span
                style={{ color: hb18.violated ? '#FF453A' : '#30D158' }}
                className="font-bold"
              >
                {hb18.maxConsecutiveStaticFrames} / {hb18.thresholdStaticFrames}
              </span>
            </div>
            <div
              style={insetSurfaceStyle}
              className="w-full h-1.5 rounded-full overflow-hidden border"
            >
              <div
                className="h-full rounded-full transition-all duration-150"
                style={{
                  width: `${staticHoldPct}%`,
                  backgroundColor: hb18.violated ? '#FF453A' : '#30D158',
                }}
              />
            </div>
            <div className="flex justify-between text-[10px] font-mono tabular-nums text-white/45">
              <span>
                {t.meanDelta}: {hb18.meanFrameDelta.toFixed(3)}
              </span>
              <span>
                {t.limitPrefix}: &lt;{hb18.thresholdStaticFrames}f
              </span>
            </div>
          </div>

          {hb18.violated && (
            <div className="text-[10px] text-[#FF6961] leading-snug">
              {hb18.remediationGuidance}
            </div>
          )}
        </div>

        {/* Live Earshot BS.1770-4 & HB19 Audio Telemetry Summary */}
        {earshotMetrics && (
          <div
            style={cardSurfaceStyle}
            className="p-3 rounded-xl border space-y-1.5 backdrop-blur-md"
          >
            <div className="flex items-center justify-between text-white/60">
              <span className="text-[11px]">{t.integratedLoudness}</span>
              <span
                style={{ color: lufsInSpec ? '#30D158' : '#FFD60A' }}
                className="font-mono font-bold tabular-nums"
              >
                {Number.isFinite(earshotMetrics.integratedLufs)
                  ? `${earshotMetrics.integratedLufs.toFixed(1)} LUFS`
                  : '-∞ LUFS'}
              </span>
            </div>
            <div className="flex items-center justify-between text-[10px] font-mono tabular-nums text-white/45">
              <span>ITU-R BS.1770-4</span>
              <span>
                {t.targetLufs}: {earshotMetrics.targetLufs.toFixed(1)} ±0.5
              </span>
            </div>
            <div
              style={{ borderColor: 'var(--vac-border-hairline, rgba(255, 255, 255, 0.08))' }}
              className="flex items-center justify-between text-[10px] font-mono tabular-nums pt-1.5 border-t"
            >
              <span className="text-white/55">{t.sidechainPump}</span>
              <span
                style={{ color: earshotMetrics.hb19Violated ? '#FF453A' : '#30D158' }}
                className="font-bold"
              >
                {earshotMetrics.hb19Violated
                  ? `BLOCKER (${earshotMetrics.pumpingAnalysis.maxAbsDeviationDb.toFixed(2)} dB)`
                  : `PASS (${earshotMetrics.pumpingAnalysis.maxAbsDeviationDb.toFixed(2)} dB)`}
              </span>
            </div>
          </div>
        )}
      </div>
    </aside>
  );
};
