import React from 'react';
import { Activity, AlertTriangle, CheckCircle2 } from '../icons';
import type {
  HB12FrameFullnessResult,
  HB17EvaluationResult,
  HB18EvaluationResult,
  MotionGateHudSnapshot,
} from '../../hud/motionGateTelemetry';
import type {
  EarshotTelemetryMetrics,
  SpringTelemetryParams,
} from '../../hooks/useStudioTelemetry';

export interface AntiSlopHudPanelProps {
  hudSnapshot: MotionGateHudSnapshot;
  hb17: HB17EvaluationResult;
  hb12: HB12FrameFullnessResult;
  hb18: HB18EvaluationResult;
  exportLocked: boolean;
  dampingSuggestion: number;
  springParams: SpringTelemetryParams;
  onApplyDampingFix: () => void;
  earshotMetrics?: EarshotTelemetryMetrics;
  className?: string;
}

const HB12_MIN_PERCENT = 70;
const HB12_MAX_PERCENT = 80;

export const AntiSlopHudPanel: React.FC<AntiSlopHudPanelProps> = ({
  hudSnapshot,
  hb17,
  hb12,
  hb18,
  exportLocked,
  dampingSuggestion,
  springParams,
  onApplyDampingFix,
  earshotMetrics,
  className = '',
}) => {
  const hb12TooSparse = hb12.violated || hb12.occupancyPercent < HB12_MIN_PERCENT;
  const hb12TooDense = hb12.occupancyPercent > HB12_MAX_PERCENT;
  const hb12Warning = hb12TooSparse || hb12TooDense;

  const blockerCount = (hb17.violated ? 1 : 0) + (hb18.violated ? 1 : 0);
  const warningCount = hb12Warning ? 1 : 0;

  const overallBadgeClass =
    blockerCount > 0
      ? 'bg-rose-950/90 text-rose-400 border-rose-800'
      : warningCount > 0
        ? 'bg-amber-950/90 text-amber-400 border-amber-800'
        : 'bg-emerald-950 text-emerald-400 border-emerald-800';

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

  return (
    <aside
      data-testid="anti-slop-hud-panel"
      className={`w-72 border-l border-[#232733] bg-[#12141a] flex flex-col shrink-0 ${className}`.trim()}
    >
      {/* Header */}
      <div className="p-3 border-b border-[#232733] flex items-center justify-between">
        <div className="flex items-center space-x-2">
          <Activity
            className={`w-4 h-4 ${
              blockerCount > 0
                ? 'text-rose-400'
                : warningCount > 0
                  ? 'text-amber-400'
                  : 'text-emerald-400'
            }`}
          />
          <span className="text-xs font-bold uppercase tracking-wider text-slate-200">
            Anti-Slop Gate
          </span>
        </div>
        <span className={`text-[10px] font-mono px-1.5 py-0.5 rounded border ${overallBadgeClass}`}>
          {overallBadgeText}
        </span>
      </div>

      <div className="flex-1 overflow-y-auto p-3 space-y-3 text-xs">
        {/* Export Gate Status */}
        <div
          data-testid="hud-export-lock"
          data-export-locked={exportLocked ? 'true' : 'false'}
          className={`p-2.5 rounded border space-y-1 transition-colors ${
            exportLocked
              ? 'bg-rose-950/35 border-rose-700/70'
              : 'bg-emerald-950/20 border-emerald-800/60'
          }`}
        >
          <div className="flex items-center justify-between">
            <span className="text-[11px] font-semibold uppercase tracking-wider text-slate-300">
              Export Gate
            </span>
            <span
              className={`font-mono text-[10px] font-bold px-1.5 py-0.5 rounded border ${
                exportLocked
                  ? 'bg-rose-950 text-rose-300 border-rose-700'
                  : 'bg-emerald-950 text-emerald-300 border-emerald-800'
              }`}
            >
              {exportLocked ? 'LOCKED' : 'CLEAR'}
            </span>
          </div>
          <div className="flex items-center justify-between text-[10px] font-mono text-slate-400">
            <span>Frame F{hudSnapshot.evaluatedAtFrame}</span>
            <span className={exportLocked ? 'text-rose-400' : 'text-emerald-400'}>
              {hudSnapshot.preflightExitCodeName}
            </span>
          </div>
        </div>

        {/* HB17: Spring Overshoot */}
        <div
          data-testid="hud-hb17-status"
          data-severity={hb17.severity}
          data-indicator-color={hb17.hudIndicatorColor}
          className={`p-2.5 rounded border space-y-2 transition-colors ${
            hb17.violated
              ? 'bg-rose-950/30 border-rose-700/70'
              : 'bg-[#181b23] border-[#232733]'
          }`}
        >
          <div className="flex items-center justify-between">
            <div className="flex items-center space-x-1.5">
              {hb17.violated ? (
                <AlertTriangle className="w-3.5 h-3.5 text-rose-400 shrink-0" />
              ) : (
                <CheckCircle2 className="w-3.5 h-3.5 text-emerald-400 shrink-0" />
              )}
              <span className="font-mono font-semibold text-slate-200">HB17</span>
              <span className="text-slate-400 text-[11px]">Spring Overshoot</span>
            </div>
            <span
              className={`text-[10px] font-mono font-bold px-1.5 py-0.5 rounded border ${
                hb17.violated
                  ? 'bg-rose-950 text-rose-300 border-rose-700'
                  : 'bg-emerald-950 text-emerald-300 border-emerald-800'
              }`}
            >
              {hb17.violated ? 'RED · BLOCKER' : 'PASS'}
            </span>
          </div>

          <div className="grid grid-cols-2 gap-1.5 text-[10px] font-mono">
            <div className="bg-[#12141a] rounded px-2 py-1 border border-[#232733]">
              <div className="text-slate-500">Peak Overshoot</div>
              <div className={hb17.violated ? 'text-rose-400 font-bold' : 'text-emerald-400 font-bold'}>
                {Number.isFinite(hb17.peakOvershootPx)
                  ? `${hb17.peakOvershootPx.toFixed(2)} px`
                  : 'NaN'}
              </div>
            </div>
            <div className="bg-[#12141a] rounded px-2 py-1 border border-[#232733]">
              <div className="text-slate-500">Reversals / Limit</div>
              <div className="text-slate-200">
                {hb17.velocityReversalCount} / ≤{hb17.overshootThresholdPx}px
              </div>
            </div>
          </div>

          <div className="flex items-center justify-between text-[10px] font-mono text-slate-500">
            <span>
              c={springParams.damping} k={springParams.stiffness} m={springParams.mass}
            </span>
            <span>{hb17.evaluationTimeMs.toFixed(2)}ms</span>
          </div>

          {hb17.violated && (
            <div className="space-y-1.5 pt-0.5">
              <div className="text-[10px] text-rose-300 leading-snug">{hb17.message}</div>
              <button
                type="button"
                data-testid="hud-damping-fix-btn"
                onClick={onApplyDampingFix}
                className="w-full py-1.5 px-2.5 rounded bg-rose-600 hover:bg-rose-500 active:bg-rose-700 text-white font-mono text-[11px] font-semibold transition-colors shadow-sm shadow-rose-900/50 cursor-pointer"
              >
                Apply Damping Fix (c = {dampingSuggestion})
              </button>
            </div>
          )}
        </div>

        {/* HB12: Visual Fullness / Bento Occupancy */}
        <div
          data-testid="hud-hb12-status"
          data-severity={hb12Warning ? 'WARNING' : 'PASS'}
          data-indicator-color={hb12Warning ? 'YELLOW' : 'GREEN'}
          className={`p-2.5 rounded border space-y-2 transition-colors ${
            hb12Warning
              ? 'bg-amber-950/25 border-amber-700/70'
              : 'bg-[#181b23] border-[#232733]'
          }`}
        >
          <div className="flex items-center justify-between">
            <div className="flex items-center space-x-1.5">
              {hb12Warning ? (
                <AlertTriangle className="w-3.5 h-3.5 text-amber-400 shrink-0" />
              ) : (
                <CheckCircle2 className="w-3.5 h-3.5 text-emerald-400 shrink-0" />
              )}
              <span className="font-mono font-semibold text-slate-200">HB12</span>
              <span className="text-slate-400 text-[11px]">Visual Fullness</span>
            </div>
            <span
              className={`text-[10px] font-mono font-bold px-1.5 py-0.5 rounded border ${
                hb12Warning
                  ? 'bg-amber-950 text-amber-300 border-amber-700'
                  : 'bg-emerald-950 text-emerald-300 border-emerald-800'
              }`}
            >
              {hb12Warning ? 'YELLOW · WARNING' : 'PASS'}
            </span>
          </div>

          <div className="space-y-1">
            <div className="flex items-center justify-between text-[11px] font-mono">
              <span className="text-slate-400">Bento Occupancy</span>
              <span className={hb12Warning ? 'text-amber-400 font-bold' : 'text-emerald-400 font-bold'}>
                {hb12.occupancyPercent.toFixed(1)}%
              </span>
            </div>
            <div className="relative w-full bg-[#12141a] h-2 rounded-full overflow-hidden border border-[#232733]">
              <div
                className={`h-full rounded-full transition-all duration-150 ${
                  hb12Warning ? 'bg-amber-400' : 'bg-emerald-500'
                }`}
                style={{ width: `${clampedFullnessPct}%` }}
              />
              {/* 70% and 80% target band guide ticks */}
              <div
                className="absolute top-0 bottom-0 w-px bg-white/40"
                style={{ left: `${HB12_MIN_PERCENT}%` }}
              />
              <div
                className="absolute top-0 bottom-0 w-px bg-white/40"
                style={{ left: `${HB12_MAX_PERCENT}%` }}
              />
            </div>
            <div className="flex justify-between text-[10px] font-mono text-slate-500">
              <span>
                Cells: {hb12.occupiedCellCount}/{hb12.totalCellCount}
              </span>
              <span>Target: 70%–80%</span>
            </div>
          </div>

          {hb12Warning && (
            <div className="text-[10px] text-amber-300 leading-snug">
              {hb12TooDense
                ? `HB12 警告：画面过密（${Math.round(hb12.occupancyPercent)}% > 80%），建议留白呼吸空间`
                : hb12.message}
            </div>
          )}
        </div>

        {/* HB18: Living Hold Static Dead-Hold Counter */}
        <div
          data-testid="hud-hb18-status"
          data-severity={hb18.severity}
          data-indicator-color={hb18.hudIndicatorColor}
          className={`p-2.5 rounded border space-y-2 transition-colors ${
            hb18.violated
              ? 'bg-rose-950/30 border-rose-700/70'
              : 'bg-[#181b23] border-[#232733]'
          }`}
        >
          <div className="flex items-center justify-between">
            <div className="flex items-center space-x-1.5">
              {hb18.violated ? (
                <AlertTriangle className="w-3.5 h-3.5 text-rose-400 shrink-0" />
              ) : (
                <CheckCircle2 className="w-3.5 h-3.5 text-emerald-400 shrink-0" />
              )}
              <span className="font-mono font-semibold text-slate-200">HB18</span>
              <span className="text-slate-400 text-[11px]">Living Hold</span>
            </div>
            <span
              className={`text-[10px] font-mono font-bold px-1.5 py-0.5 rounded border ${
                hb18.violated
                  ? 'bg-rose-950 text-rose-300 border-rose-700'
                  : 'bg-emerald-950 text-emerald-300 border-emerald-800'
              }`}
            >
              {hb18.violated ? 'RED · BLOCKER' : 'PASS'}
            </span>
          </div>

          <div className="space-y-1">
            <div className="flex items-center justify-between text-[11px] font-mono">
              <span className="text-slate-400">Consecutive Static</span>
              <span className={hb18.violated ? 'text-rose-400 font-bold' : 'text-emerald-400 font-bold'}>
                {hb18.maxConsecutiveStaticFrames} / {hb18.thresholdStaticFrames}
              </span>
            </div>
            <div className="w-full bg-[#12141a] h-1.5 rounded-full overflow-hidden border border-[#232733]">
              <div
                className={`h-full rounded-full transition-all duration-150 ${
                  hb18.violated ? 'bg-rose-500' : 'bg-emerald-500'
                }`}
                style={{ width: `${staticHoldPct}%` }}
              />
            </div>
            <div className="flex justify-between text-[10px] font-mono text-slate-500">
              <span>Mean Δ: {hb18.meanFrameDelta.toFixed(3)}</span>
              <span>Limit: &lt;{hb18.thresholdStaticFrames}f</span>
            </div>
          </div>

          {hb18.violated && (
            <div className="text-[10px] text-rose-300 leading-snug">
              {hb18.remediationGuidance}
            </div>
          )}
        </div>

        {/* Live Earshot BS.1770-4 & HB19 Audio Telemetry Summary */}
        {earshotMetrics && (
          <div className="p-2.5 rounded bg-[#181b23] border border-[#232733] space-y-1.5">
            <div className="flex items-center justify-between text-slate-400">
              <span>Integrated Loudness</span>
              <span
                className={`font-mono font-bold ${
                  lufsInSpec ? 'text-emerald-400' : 'text-amber-400'
                }`}
              >
                {Number.isFinite(earshotMetrics.integratedLufs)
                  ? `${earshotMetrics.integratedLufs.toFixed(1)} LUFS`
                  : '-∞ LUFS'}
              </span>
            </div>
            <div className="flex items-center justify-between text-[10px] font-mono text-slate-500">
              <span>ITU-R BS.1770-4</span>
              <span>Target: {earshotMetrics.targetLufs.toFixed(1)} ±0.5</span>
            </div>
            <div className="flex items-center justify-between text-[10px] font-mono pt-1 border-t border-[#232733]">
              <span className="text-slate-400">HB19 Sidechain Pump</span>
              <span
                className={
                  earshotMetrics.hb19Violated
                    ? 'text-rose-400 font-bold'
                    : 'text-emerald-400 font-bold'
                }
              >
                {earshotMetrics.hb19Violated
                  ? `FAIL (${earshotMetrics.pumpingAnalysis.maxAbsDeviationDb.toFixed(2)} dB)`
                  : `PASS (${earshotMetrics.pumpingAnalysis.maxAbsDeviationDb.toFixed(2)} dB)`}
              </span>
            </div>
          </div>
        )}
      </div>
    </aside>
  );
};
