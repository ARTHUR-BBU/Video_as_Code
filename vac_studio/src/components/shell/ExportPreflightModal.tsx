import React, { useEffect } from 'react';
import {
  X,
  CheckCircle2,
  AlertTriangle,
  ShieldAlert,
  RefreshCw,
  Wrench,
} from 'lucide-react';
import type {
  HB17EvaluationResult,
  HB12FrameFullnessResult,
  HB18EvaluationResult,
} from '../../hud/motionGateTelemetry';
import type { EarshotTelemetryMetrics } from '../../hooks/useStudioTelemetry';

export interface PreflightResultSummary {
  ok?: boolean;
  blocked?: boolean;
  status?: string;
  exitCode?: string;
  jobId?: string;
  reason?: string;
  evaluatedAtFrame?: number;
}

export interface ExportPreflightModalProps {
  isOpen: boolean;
  onClose: () => void;
  onRerunPreflight: () => void;
  isRunning?: boolean;
  preflightResult?: PreflightResultSummary | null;
  hb17?: HB17EvaluationResult | null;
  hb12?: HB12FrameFullnessResult | null;
  hb18?: HB18EvaluationResult | null;
  earshotMetrics?: EarshotTelemetryMetrics | null;
  dampingSuggestion?: number;
  onApplyDampingFix?: () => void;
  locale?: 'en' | 'zh';
}

const COPY = {
  en: {
    title: 'Export Pre-Flight Gate',
    subtitle: 'Deterministic Anti-Slop & Broadcast Loudness Verification',
    blockedBannerTitle: 'Export Blocked by Hard-Ban Gate',
    readyBannerTitle: 'Pre-Flight Clear',
    jobLabel: 'Job ID',
    hb17Title: 'HB17 · Spring Physics Overshoot',
    hb12Title: 'HB12 · Visual Fullness (Bento)',
    hb18Title: 'HB18 · Living Hold Continuity',
    hb19Title: 'HB19 · Earshot Loudness & Pumping',
    statusPass: 'PASS',
    statusWarn: 'WARNING',
    statusBlocked: 'BLOCKED',
    applyDampingFix: 'Apply Critical Damping Fix',
    rerunPreflight: 'Re-run Preflight',
    rerunning: 'Running...',
    close: 'Close',
    noData: 'Awaiting telemetry',
  },
  zh: {
    title: '导出前门禁预检',
    subtitle: '确定性反廉价门禁与广电响度校验',
    blockedBannerTitle: '导出已被硬阻断门禁拦截',
    readyBannerTitle: '预检全部通过',
    jobLabel: '任务编号',
    hb17Title: 'HB17 · 弹簧物理过冲检测',
    hb12Title: 'HB12 · 画面饱满度 (Bento)',
    hb18Title: 'HB18 · 活态停留连续性',
    hb19Title: 'HB19 · Earshot 响度与抽吸抑制',
    statusPass: 'PASS',
    statusWarn: 'WARNING',
    statusBlocked: 'BLOCKED',
    applyDampingFix: '一键修复临界阻尼',
    rerunPreflight: '重新运行预检',
    rerunning: '预检中...',
    close: '关闭',
    noData: '等待遥测数据',
  },
} as const;

export const ExportPreflightModal: React.FC<ExportPreflightModalProps> = ({
  isOpen,
  onClose,
  onRerunPreflight,
  isRunning = false,
  preflightResult = null,
  hb17 = null,
  hb12 = null,
  hb18 = null,
  earshotMetrics = null,
  dampingSuggestion,
  onApplyDampingFix,
  locale = 'en',
}) => {
  const t = COPY[locale];

  useEffect(() => {
    if (!isOpen) return;
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        onClose();
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [isOpen, onClose]);

  if (!isOpen) return null;

  const hb17Blocked = Boolean(hb17?.violated || hb17?.exportLocked);
  const hb18Blocked = Boolean(hb18?.violated || hb18?.exportLocked);
  const hb19Blocked = Boolean(earshotMetrics?.hb19Violated);
  const hb12Warn = Boolean(
    hb12 && (hb12.violated || hb12.occupancyPercent < 70 || hb12.occupancyPercent > 80)
  );

  const isBlocked = Boolean(
    preflightResult?.blocked || hb17Blocked || hb18Blocked || hb19Blocked
  );

  const resolvedExitCode =
    preflightResult?.exitCode ||
    (hb18Blocked
      ? 'EXIT_CODE_HB18_LIVING_HOLD_VIOLATION'
      : hb17Blocked
        ? 'EXIT_CODE_HB17_OVERSHOOT_VIOLATION'
        : hb19Blocked
          ? 'EXIT_CODE_HB19_PUMPING_VIOLATION'
          : undefined);

  const checkRows: Array<{
    id: string;
    title: string;
    detail: string;
    state: 'PASS' | 'WARNING' | 'BLOCKED';
  }> = [
    {
      id: 'hb17',
      title: t.hb17Title,
      detail: hb17
        ? `${hb17.peakOvershootPx.toFixed(2)}px / ${hb17.overshootThresholdPx.toFixed(1)}px · rev ${hb17.velocityReversalCount}`
        : t.noData,
      state: hb17Blocked ? 'BLOCKED' : 'PASS',
    },
    {
      id: 'hb12',
      title: t.hb12Title,
      detail: hb12
        ? `${hb12.occupancyPercent.toFixed(1)}% (target 70–80%)`
        : t.noData,
      state: hb12Warn ? 'WARNING' : 'PASS',
    },
    {
      id: 'hb18',
      title: t.hb18Title,
      detail: hb18
        ? `${hb18.maxConsecutiveStaticFrames}f / ${hb18.thresholdStaticFrames}f`
        : t.noData,
      state: hb18Blocked ? 'BLOCKED' : 'PASS',
    },
    {
      id: 'hb19',
      title: t.hb19Title,
      detail: earshotMetrics
        ? `${earshotMetrics.integratedLufs.toFixed(1)} LUFS (target ${earshotMetrics.targetLufs.toFixed(1)} LUFS) · ${
            earshotMetrics.hb19Violated ? 'PUMPING' : 'STOP-DOWN OK'
          }`
        : t.noData,
      state: hb19Blocked ? 'BLOCKED' : 'PASS',
    },
  ];

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center p-4"
      style={{
        background: 'rgba(0, 0, 0, 0.56)',
        backdropFilter: 'blur(6px)',
        WebkitBackdropFilter: 'blur(6px)',
      }}
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="preflight-modal-title"
        data-testid="export-preflight-modal"
        className="w-full max-w-[520px] rounded-xl overflow-hidden flex flex-col"
        style={{
          background: 'var(--vac-glass-bg, rgba(20, 22, 27, 0.78))',
          backdropFilter: 'var(--vac-glass-blur, blur(20px))',
          WebkitBackdropFilter: 'var(--vac-glass-blur, blur(20px))',
          border: '1px solid var(--vac-hairline-strong, rgba(255, 255, 255, 0.14))',
          boxShadow: '0 24px 64px rgba(0, 0, 0, 0.65)',
          color: 'var(--vac-text-primary, #F5F5F7)',
        }}
      >
        {/* Header */}
        <div
          className="px-5 py-4 flex items-start justify-between gap-3"
          style={{
            borderBottom: '1px solid var(--vac-hairline, rgba(255, 255, 255, 0.08))',
          }}
        >
          <div className="min-w-0">
            <h2
              id="preflight-modal-title"
              className="text-[14px] font-semibold tracking-tight"
            >
              {t.title}
            </h2>
            <p
              className="text-[11.5px] mt-0.5"
              style={{ color: 'var(--vac-text-secondary, #98989D)' }}
            >
              {t.subtitle}
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label={t.close}
            className="w-7 h-7 rounded-lg flex items-center justify-center transition-colors shrink-0"
            style={{
              background: 'var(--vac-bg-elevated, #1C1F26)',
              border: '1px solid var(--vac-hairline, rgba(255, 255, 255, 0.08))',
              color: 'var(--vac-text-secondary, #98989D)',
            }}
          >
            <X className="w-3.5 h-3.5" />
          </button>
        </div>

        {/* Body */}
        <div className="p-5 space-y-4">
          {/* Status Banner: Blocked vs Ready */}
          {isBlocked ? (
            <div
              data-testid="preflight-blocked-banner"
              className="p-3.5 rounded-xl space-y-2.5"
              style={{
                background: 'rgba(255, 69, 58, 0.14)',
                border: '1px solid rgba(255, 69, 58, 0.42)',
              }}
            >
              <div className="flex items-start gap-2.5">
                <ShieldAlert
                  className="w-4 h-4 shrink-0 mt-0.5"
                  style={{ color: 'var(--vac-red, #FF453A)' }}
                />
                <div className="min-w-0 flex-1 space-y-1">
                  <div
                    className="text-[12.5px] font-semibold"
                    style={{ color: 'var(--vac-red, #FF453A)' }}
                  >
                    {t.blockedBannerTitle}
                  </div>
                  {resolvedExitCode && (
                    <div
                      data-testid="preflight-exit-code"
                      className="text-[11px] font-mono break-all px-2 py-1 rounded-md inline-block"
                      style={{
                        background: 'rgba(13, 14, 17, 0.65)',
                        color: '#FF8A80',
                        border: '1px solid rgba(255, 69, 58, 0.3)',
                      }}
                    >
                      {resolvedExitCode}
                    </div>
                  )}
                  {preflightResult?.reason && (
                    <p
                      className="text-[11.5px]"
                      style={{ color: 'var(--vac-text-secondary, #98989D)' }}
                    >
                      {preflightResult.reason}
                    </p>
                  )}
                </div>
              </div>

              {hb17Blocked && onApplyDampingFix && (
                <div className="pt-1 flex items-center justify-end">
                  <button
                    type="button"
                    data-testid="preflight-apply-damping-btn"
                    onClick={onApplyDampingFix}
                    className="h-7 px-3 rounded-lg flex items-center gap-1.5 text-[11.5px] font-semibold transition-opacity hover:opacity-90"
                    style={{
                      background: 'var(--vac-blue, #0A84FF)',
                      color: '#FFFFFF',
                    }}
                  >
                    <Wrench className="w-3.5 h-3.5" />
                    <span>
                      {t.applyDampingFix}
                      {typeof dampingSuggestion === 'number'
                        ? ` (damping=${dampingSuggestion})`
                        : ''}
                    </span>
                  </button>
                </div>
              )}
            </div>
          ) : (
            <div
              data-testid="preflight-ready-banner"
              className="p-3.5 rounded-xl flex items-center justify-between gap-3"
              style={{
                background: 'rgba(48, 209, 88, 0.12)',
                border: '1px solid rgba(48, 209, 88, 0.34)',
              }}
            >
              <div className="flex items-center gap-2.5 min-w-0">
                <CheckCircle2
                  className="w-4 h-4 shrink-0"
                  style={{ color: 'var(--vac-green, #30D158)' }}
                />
                <div className="min-w-0">
                  <div
                    className="text-[12.5px] font-semibold"
                    style={{ color: 'var(--vac-green, #30D158)' }}
                  >
                    {t.readyBannerTitle}
                  </div>
                  <div
                    className="text-[11px] font-mono truncate"
                    style={{ color: 'var(--vac-text-secondary, #98989D)' }}
                  >
                    READY_FOR_RENDER
                    {preflightResult?.jobId ? ` · ${t.jobLabel}: ${preflightResult.jobId}` : ''}
                  </div>
                </div>
              </div>
              <span
                className="px-2 py-0.5 rounded-full text-[10px] font-mono font-semibold shrink-0"
                style={{
                  background: 'rgba(48, 209, 88, 0.2)',
                  color: 'var(--vac-green, #30D158)',
                }}
              >
                {t.statusPass}
              </span>
            </div>
          )}

          {/* Live Pre-Flight Check Rows */}
          <div className="space-y-2">
            {checkRows.map((row) => {
              const badgeColor =
                row.state === 'PASS'
                  ? 'var(--vac-green, #30D158)'
                  : row.state === 'WARNING'
                    ? 'var(--vac-amber, #FFD60A)'
                    : 'var(--vac-red, #FF453A)';
              const badgeBg =
                row.state === 'PASS'
                  ? 'rgba(48, 209, 88, 0.14)'
                  : row.state === 'WARNING'
                    ? 'rgba(255, 214, 10, 0.15)'
                    : 'rgba(255, 69, 58, 0.16)';

              return (
                <div
                  key={row.id}
                  data-testid={`preflight-row-${row.id}`}
                  className="px-3 py-2.5 rounded-lg flex items-center justify-between gap-3"
                  style={{
                    background: 'var(--vac-bg-elevated, #1C1F26)',
                    border: '1px solid var(--vac-hairline, rgba(255, 255, 255, 0.08))',
                  }}
                >
                  <div className="min-w-0">
                    <div className="text-[12px] font-medium truncate">{row.title}</div>
                    <div
                      className="text-[11px] font-mono truncate mt-0.5"
                      style={{
                        color: 'var(--vac-text-secondary, #98989D)',
                        fontVariantNumeric: 'tabular-nums',
                      }}
                    >
                      {row.detail}
                    </div>
                  </div>
                  <span
                    className="px-2 py-0.5 rounded-md text-[10px] font-mono font-semibold flex items-center gap-1 shrink-0"
                    style={{
                      background: badgeBg,
                      color: badgeColor,
                    }}
                  >
                    {row.state === 'PASS' ? (
                      <CheckCircle2 className="w-3 h-3" />
                    ) : (
                      <AlertTriangle className="w-3 h-3" />
                    )}
                    <span>
                      {row.state === 'PASS'
                        ? t.statusPass
                        : row.state === 'WARNING'
                          ? t.statusWarn
                          : t.statusBlocked}
                    </span>
                  </span>
                </div>
              );
            })}
          </div>
        </div>

        {/* Footer Actions */}
        <div
          className="px-5 py-3.5 flex items-center justify-end gap-2"
          style={{
            background: 'rgba(13, 14, 17, 0.55)',
            borderTop: '1px solid var(--vac-hairline, rgba(255, 255, 255, 0.08))',
          }}
        >
          <button
            type="button"
            data-testid="preflight-rerun-btn"
            disabled={isRunning}
            onClick={onRerunPreflight}
            className="h-8 px-3 rounded-lg flex items-center gap-1.5 text-[12px] font-medium transition-colors"
            style={{
              background: 'var(--vac-bg-elevated, #1C1F26)',
              border: '1px solid var(--vac-hairline-strong, rgba(255, 255, 255, 0.14))',
              color: 'var(--vac-text-primary, #F5F5F7)',
              opacity: isRunning ? 0.65 : 1,
            }}
          >
            <RefreshCw className={`w-3.5 h-3.5 ${isRunning ? 'animate-spin' : ''}`} />
            <span>{isRunning ? t.rerunning : t.rerunPreflight}</span>
          </button>

          <button
            type="button"
            data-testid="preflight-close-btn"
            onClick={onClose}
            className="h-8 px-3.5 rounded-lg text-[12px] font-semibold transition-opacity hover:opacity-90"
            style={{
              background: isBlocked
                ? 'var(--vac-bg-elevated, #1C1F26)'
                : 'var(--vac-blue, #0A84FF)',
              border: '1px solid var(--vac-hairline-strong, rgba(255, 255, 255, 0.14))',
              color: '#FFFFFF',
            }}
          >
            {t.close}
          </button>
        </div>
      </div>
    </div>
  );
};
