import React, { useEffect, useState } from 'react';
import {
  X,
  CheckCircle2,
  AlertTriangle,
  ShieldAlert,
  RefreshCw,
  Wrench,
  Film,
  Download,
  Play,
  Clock,
} from '../icons';
import type {
  HB17EvaluationResult,
  HB12FrameFullnessResult,
  HB18EvaluationResult,
} from '../../hud/motionGateTelemetry';
import type { EarshotTelemetryMetrics } from '../../hooks/useStudioTelemetry';

export type ExportPresetId = 'mp4_h264' | 'prores_422_hq';

export type ExportRenderJobStatus =
  | 'QUEUED'
  | 'PREFLIGHT_BLOCKED'
  | 'RENDERING'
  | 'COMPLETED'
  | 'CANCELLED'
  | 'FAILED';

export interface ExportRenderJobState {
  jobId: string;
  status: ExportRenderJobStatus;
  preset: ExportPresetId;
  frame: number;
  totalFrames: number;
  percent: number;
  elapsedMs?: number;
  etaMs?: number;
  outputPath?: string;
  artifactUrl?: string;
  fileSizeBytes?: number;
  durationSec?: number;
  measuredLufs?: number;
  codecSummary?: string;
  error?: string;
}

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
  selectedPreset?: ExportPresetId;
  onChangePreset?: (preset: ExportPresetId) => void;
  renderJob?: ExportRenderJobState | null;
  onStartExport?: (preset: ExportPresetId) => Promise<void> | void;
  onCancelExport?: (jobId: string) => Promise<void> | void;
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
    presetSectionTitle: 'Export Format Preset',
    presetMp4Title: 'MP4 (H.264 · AAC -14 LUFS)',
    presetMp4Desc: 'Delivery Master · BT.709 · Web & Social',
    presetProresTitle: 'ProRes 422 HQ (.mov · PCM 24-bit)',
    presetProresDesc: 'Post-Production · 10-bit · Broadcast Master',
    startExport: 'Start Production Export',
    startingExport: 'Rendering...',
    cancelExport: 'Cancel Export',
    progressQueued: 'Queued for Production Render',
    progressRendering: 'Rendering Production Master',
    frameLabel: 'Frame',
    etaLabel: 'ETA',
    elapsedLabel: 'Elapsed',
    artifactReadyTitle: 'Production Master Ready',
    proresBadgeTitle: 'Apple ProRes 422 HQ Delivery Master',
    proresBrowserHint:
      'Browsers do not decode ProRes natively. Download the .mov master for NLE / color grading.',
    downloadMaster: 'Download Master (.mov)',
    downloadMp4: 'Download MP4',
    copyOutputPath: 'Copy Output Path',
    copiedOutputPath: 'Copied',
    renderFailedTitle: 'Production Render Failed',
    renderCancelledTitle: 'Export Cancelled',
    codecFallbackMp4: 'H.264 · AAC 48kHz',
    codecFallbackProres: 'ProRes 422 HQ · PCM 24-bit',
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
    presetSectionTitle: '导出格式预设',
    presetMp4Title: 'MP4 (H.264 · AAC -14 LUFS)',
    presetMp4Desc: '发行母版 · BT.709 · 网页与社媒直出',
    presetProresTitle: 'ProRes 422 HQ (.mov · PCM 24-bit)',
    presetProresDesc: '后期母带 · 10-bit · 广电级编辑母版',
    startExport: '开始正式导出',
    startingExport: '渲染中...',
    cancelExport: '取消导出',
    progressQueued: '正在排队等待正式渲染',
    progressRendering: '正在渲染正式母版',
    frameLabel: '帧进度',
    etaLabel: '预计剩余',
    elapsedLabel: '已耗时',
    artifactReadyTitle: '正式母版已就绪',
    proresBadgeTitle: 'Apple ProRes 422 HQ 交付母带',
    proresBrowserHint:
      '浏览器不支持原生解码 ProRes，请下载 .mov 母带文件导入非编或调色软件。',
    downloadMaster: '下载母带 (.mov)',
    downloadMp4: '下载 MP4',
    copyOutputPath: '复制输出路径',
    copiedOutputPath: '已复制',
    renderFailedTitle: '正式渲染失败',
    renderCancelledTitle: '导出已取消',
    codecFallbackMp4: 'H.264 · AAC 48kHz',
    codecFallbackProres: 'ProRes 422 HQ · PCM 24-bit',
  },
} as const;

function formatFileSize(bytes?: number): string {
  if (typeof bytes !== 'number' || !Number.isFinite(bytes) || bytes < 0) {
    return '—';
  }
  if (bytes >= 1024 * 1024) {
    return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
  }
  if (bytes >= 1024) {
    return `${(bytes / 1024).toFixed(1)} KB`;
  }
  return `${Math.round(bytes)} B`;
}

function formatDuration(sec?: number): string {
  if (typeof sec !== 'number' || !Number.isFinite(sec) || sec < 0) {
    return '—';
  }
  if (sec < 60) {
    return `${sec.toFixed(1)}s`;
  }
  const mins = Math.floor(sec / 60);
  const rem = sec % 60;
  return `${mins}m ${rem.toFixed(1)}s`;
}

function formatMs(ms?: number): string {
  if (typeof ms !== 'number' || !Number.isFinite(ms) || ms < 0) {
    return '--';
  }
  const totalSec = Math.max(0, Math.ceil(ms / 1000));
  if (totalSec < 60) {
    return `${totalSec}s`;
  }
  const mins = Math.floor(totalSec / 60);
  const rem = totalSec % 60;
  return `${mins}m ${rem}s`;
}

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
  selectedPreset,
  onChangePreset,
  renderJob = null,
  onStartExport,
  onCancelExport,
}) => {
  const t = COPY[locale];
  const [internalPreset, setInternalPreset] = useState<ExportPresetId>('mp4_h264');
  const [copiedPath, setCopiedPath] = useState(false);

  const activePreset: ExportPresetId = selectedPreset ?? internalPreset;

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

  useEffect(() => {
    setCopiedPath(false);
  }, [renderJob?.outputPath, isOpen]);

  if (!isOpen) return null;

  const hb17Blocked = Boolean(hb17?.violated || hb17?.exportLocked);
  const hb18Blocked = Boolean(hb18?.violated || hb18?.exportLocked);
  const hb19Blocked = Boolean(earshotMetrics?.hb19Violated);
  const hb12Warn = Boolean(
    hb12 && (hb12.violated || hb12.occupancyPercent < 70 || hb12.occupancyPercent > 80)
  );

  const isBlocked = Boolean(
    preflightResult?.blocked ||
      hb17Blocked ||
      hb18Blocked ||
      hb19Blocked ||
      renderJob?.status === 'PREFLIGHT_BLOCKED'
  );

  const isRenderActive =
    renderJob?.status === 'QUEUED' || renderJob?.status === 'RENDERING';
  const isRenderCompleted = renderJob?.status === 'COMPLETED';
  const isRenderFailed = renderJob?.status === 'FAILED';
  const isRenderCancelled = renderJob?.status === 'CANCELLED';

  const resolvedExitCode =
    preflightResult?.exitCode ||
    (hb18Blocked
      ? 'EXIT_CODE_HB18_LIVING_HOLD_VIOLATION'
      : hb17Blocked
        ? 'EXIT_CODE_HB17_OVERSHOOT_VIOLATION'
        : hb19Blocked
          ? 'EXIT_CODE_HB19_PUMPING_VIOLATION'
          : undefined);

  const handleSelectPreset = (preset: ExportPresetId) => {
    if (isRenderActive) return;
    setInternalPreset(preset);
    onChangePreset?.(preset);
  };

  const handleCopyPath = async () => {
    const pathToCopy = renderJob?.outputPath;
    if (!pathToCopy) return;
    try {
      if (navigator.clipboard && typeof navigator.clipboard.writeText === 'function') {
        await navigator.clipboard.writeText(pathToCopy);
      }
      setCopiedPath(true);
      window.setTimeout(() => setCopiedPath(false), 2000);
    } catch {
      setCopiedPath(false);
    }
  };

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

  const clampedPercent = renderJob
    ? Math.min(100, Math.max(0, Number.isFinite(renderJob.percent) ? renderJob.percent : 0))
    : 0;
  const displayPercent = Number.isInteger(clampedPercent)
    ? `${clampedPercent}%`
    : `${clampedPercent.toFixed(1)}%`;

  const artifactCodecText =
    renderJob?.codecSummary ||
    (renderJob?.preset === 'prores_422_hq'
      ? t.codecFallbackProres
      : t.codecFallbackMp4);

  const artifactLufsText =
    typeof renderJob?.measuredLufs === 'number' && Number.isFinite(renderJob.measuredLufs)
      ? `${renderJob.measuredLufs.toFixed(1)} LUFS`
      : '-14.0 LUFS';

  const startButtonDisabled = isBlocked || isRenderActive || isRunning;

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
        className="w-full max-w-[580px] max-h-[90vh] rounded-xl overflow-hidden flex flex-col"
        style={{
          background: 'var(--vac-glass-bg, rgba(20, 22, 27, 0.78))',
          backdropFilter: 'blur(var(--vac-glass-blur, 20px))',
          WebkitBackdropFilter: 'blur(var(--vac-glass-blur, 20px))',
          border: '1px solid var(--vac-hairline-strong, rgba(255, 255, 255, 0.14))',
          boxShadow: '0 24px 64px rgba(0, 0, 0, 0.65)',
          color: 'var(--vac-text-primary, #F5F5F7)',
        }}
      >
        {/* Header */}
        <div
          className="px-5 py-4 flex items-start justify-between gap-3 shrink-0"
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

        {/* Scrollable Body */}
        <div className="p-5 space-y-4 flex-1 min-h-0 overflow-y-auto">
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
                  {(preflightResult?.reason || renderJob?.error) && (
                    <p
                      className="text-[11.5px]"
                      style={{ color: 'var(--vac-text-secondary, #98989D)' }}
                    >
                      {preflightResult?.reason || renderJob?.error}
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

          {/* M7 Section 1: Export Format Preset Selector */}
          <div className="space-y-2">
            <div
              className="text-[11px] font-semibold uppercase tracking-wider"
              style={{ color: 'var(--vac-text-secondary, #98989D)' }}
            >
              {t.presetSectionTitle}
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
              {/* MP4 H.264 Card */}
              <button
                type="button"
                data-testid="export-preset-mp4"
                aria-pressed={activePreset === 'mp4_h264'}
                disabled={isRenderActive}
                onClick={() => handleSelectPreset('mp4_h264')}
                className="p-3 rounded-xl text-left transition-all flex flex-col gap-1.5 min-w-0"
                style={{
                  background:
                    activePreset === 'mp4_h264'
                      ? 'var(--vac-accent-blue-soft, rgba(10, 132, 255, 0.16))'
                      : 'var(--vac-bg-elevated, #1C1F26)',
                  border:
                    activePreset === 'mp4_h264'
                      ? '1px solid var(--vac-blue, #0A84FF)'
                      : '1px solid var(--vac-hairline, rgba(255, 255, 255, 0.08))',
                  opacity: isRenderActive ? 0.6 : 1,
                  cursor: isRenderActive ? 'not-allowed' : 'pointer',
                }}
              >
                <div className="flex items-center justify-between gap-2 w-full">
                  <span className="flex items-center gap-1.5 min-w-0">
                    <Film
                      className="w-3.5 h-3.5 shrink-0"
                      style={{
                        color:
                          activePreset === 'mp4_h264'
                            ? 'var(--vac-blue, #0A84FF)'
                            : 'var(--vac-text-secondary, #98989D)',
                      }}
                    />
                    <span className="text-[12px] font-semibold truncate">
                      {t.presetMp4Title}
                    </span>
                  </span>
                  <span
                    className="px-1.5 py-0.5 rounded text-[9.5px] font-mono font-semibold shrink-0"
                    style={{
                      background: 'rgba(13, 14, 17, 0.55)',
                      color:
                        activePreset === 'mp4_h264'
                          ? 'var(--vac-blue, #0A84FF)'
                          : 'var(--vac-text-secondary, #98989D)',
                    }}
                  >
                    .mp4
                  </span>
                </div>
                <div
                  className="text-[11px] truncate w-full"
                  style={{ color: 'var(--vac-text-secondary, #98989D)' }}
                >
                  {t.presetMp4Desc}
                </div>
              </button>

              {/* ProRes 422 HQ Card */}
              <button
                type="button"
                data-testid="export-preset-prores"
                aria-pressed={activePreset === 'prores_422_hq'}
                disabled={isRenderActive}
                onClick={() => handleSelectPreset('prores_422_hq')}
                className="p-3 rounded-xl text-left transition-all flex flex-col gap-1.5 min-w-0"
                style={{
                  background:
                    activePreset === 'prores_422_hq'
                      ? 'var(--vac-accent-blue-soft, rgba(10, 132, 255, 0.16))'
                      : 'var(--vac-bg-elevated, #1C1F26)',
                  border:
                    activePreset === 'prores_422_hq'
                      ? '1px solid var(--vac-blue, #0A84FF)'
                      : '1px solid var(--vac-hairline, rgba(255, 255, 255, 0.08))',
                  opacity: isRenderActive ? 0.6 : 1,
                  cursor: isRenderActive ? 'not-allowed' : 'pointer',
                }}
              >
                <div className="flex items-center justify-between gap-2 w-full">
                  <span className="flex items-center gap-1.5 min-w-0">
                    <Film
                      className="w-3.5 h-3.5 shrink-0"
                      style={{
                        color:
                          activePreset === 'prores_422_hq'
                            ? 'var(--vac-blue, #0A84FF)'
                            : 'var(--vac-text-secondary, #98989D)',
                      }}
                    />
                    <span className="text-[12px] font-semibold truncate">
                      {t.presetProresTitle}
                    </span>
                  </span>
                  <span
                    className="px-1.5 py-0.5 rounded text-[9.5px] font-mono font-semibold shrink-0"
                    style={{
                      background: 'rgba(13, 14, 17, 0.55)',
                      color:
                        activePreset === 'prores_422_hq'
                          ? 'var(--vac-blue, #0A84FF)'
                          : 'var(--vac-text-secondary, #98989D)',
                    }}
                  >
                    .mov
                  </span>
                </div>
                <div
                  className="text-[11px] truncate w-full"
                  style={{ color: 'var(--vac-text-secondary, #98989D)' }}
                >
                  {t.presetProresDesc}
                </div>
              </button>
            </div>
          </div>

          {/* M7 Section 2: Live Render Progress Panel */}
          {isRenderActive && renderJob && (
            <div
              data-testid="export-progress-panel"
              className="p-3.5 rounded-xl space-y-2.5"
              style={{
                background: 'var(--vac-bg-elevated, #1C1F26)',
                border: '1px solid rgba(10, 132, 255, 0.36)',
              }}
            >
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-2 min-w-0">
                  <RefreshCw
                    className="w-3.5 h-3.5 animate-spin shrink-0"
                    style={{ color: 'var(--vac-blue, #0A84FF)' }}
                  />
                  <span className="text-[12px] font-semibold truncate">
                    {renderJob.status === 'QUEUED'
                      ? t.progressQueued
                      : t.progressRendering}
                  </span>
                </div>
                <span
                  className="text-[12px] font-mono font-semibold shrink-0"
                  style={{
                    color: 'var(--vac-blue, #0A84FF)',
                    fontVariantNumeric: 'tabular-nums',
                  }}
                >
                  {displayPercent}
                </span>
              </div>

              {/* Smooth Apple Progress Bar */}
              <div
                className="w-full h-2 rounded-full overflow-hidden"
                style={{
                  background: 'rgba(255, 255, 255, 0.08)',
                }}
              >
                <div
                  data-testid="export-progress-bar"
                  role="progressbar"
                  aria-valuenow={Math.round(clampedPercent)}
                  aria-valuemin={0}
                  aria-valuemax={100}
                  className="h-full rounded-full transition-[width] duration-200 ease-out"
                  style={{
                    width: `${clampedPercent}%`,
                    background: 'var(--vac-blue, #0A84FF)',
                  }}
                />
              </div>

              {/* Frame / ETA / Elapsed Telemetry Row */}
              <div
                className="flex flex-wrap items-center justify-between gap-2 text-[11px] font-mono"
                style={{
                  color: 'var(--vac-text-secondary, #98989D)',
                  fontVariantNumeric: 'tabular-nums',
                }}
              >
                <span>
                  {t.frameLabel}: {renderJob.frame} / {renderJob.totalFrames}
                </span>
                <span className="flex items-center gap-3">
                  {typeof renderJob.elapsedMs === 'number' && (
                    <span>
                      {t.elapsedLabel}: {formatMs(renderJob.elapsedMs)}
                    </span>
                  )}
                  <span className="inline-flex items-center gap-1">
                    <Clock className="w-3 h-3" />
                    {t.etaLabel}: {formatMs(renderJob.etaMs)}
                  </span>
                </span>
              </div>
            </div>
          )}

          {/* Render Failed / Cancelled Notice */}
          {(isRenderFailed || isRenderCancelled) && renderJob && (
            <div
              className="p-3 rounded-xl flex items-start gap-2.5"
              style={{
                background: isRenderFailed
                  ? 'rgba(255, 69, 58, 0.12)'
                  : 'rgba(255, 214, 10, 0.12)',
                border: isRenderFailed
                  ? '1px solid rgba(255, 69, 58, 0.36)'
                  : '1px solid rgba(255, 214, 10, 0.32)',
              }}
            >
              <AlertTriangle
                className="w-4 h-4 shrink-0 mt-0.5"
                style={{
                  color: isRenderFailed
                    ? 'var(--vac-red, #FF453A)'
                    : 'var(--vac-amber, #FFD60A)',
                }}
              />
              <div className="min-w-0 flex-1">
                <div
                  className="text-[12px] font-semibold"
                  style={{
                    color: isRenderFailed
                      ? 'var(--vac-red, #FF453A)'
                      : 'var(--vac-amber, #FFD60A)',
                  }}
                >
                  {isRenderFailed ? t.renderFailedTitle : t.renderCancelledTitle}
                </div>
                {renderJob.error && (
                  <div
                    className="text-[11px] font-mono break-words mt-0.5"
                    style={{ color: 'var(--vac-text-secondary, #98989D)' }}
                  >
                    {renderJob.error}
                  </div>
                )}
              </div>
            </div>
          )}

          {/* M7 Section 3: Completed Artifact Playback & Delivery Card */}
          {isRenderCompleted && renderJob && (
            <div
              data-testid="export-artifact-card"
              className="p-3.5 rounded-xl space-y-3"
              style={{
                background: 'var(--vac-bg-elevated, #1C1F26)',
                border: '1px solid rgba(48, 209, 88, 0.38)',
              }}
            >
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-2 min-w-0">
                  <CheckCircle2
                    className="w-4 h-4 shrink-0"
                    style={{ color: 'var(--vac-green, #30D158)' }}
                  />
                  <span
                    className="text-[12.5px] font-semibold truncate"
                    style={{ color: 'var(--vac-green, #30D158)' }}
                  >
                    {t.artifactReadyTitle}
                  </span>
                </div>
                {renderJob.artifactUrl && renderJob.preset === 'mp4_h264' && (
                  <a
                    href={renderJob.artifactUrl}
                    download
                    className="h-6 px-2.5 rounded-md inline-flex items-center gap-1 text-[11px] font-medium transition-opacity hover:opacity-90 shrink-0"
                    style={{
                      background: 'rgba(10, 132, 255, 0.16)',
                      color: 'var(--vac-blue, #0A84FF)',
                      border: '1px solid rgba(10, 132, 255, 0.34)',
                    }}
                  >
                    <Download className="w-3 h-3" />
                    <span>{t.downloadMp4}</span>
                  </a>
                )}
              </div>

              {/* Native MP4 Video Player OR ProRes Delivery Badge */}
              {renderJob.preset === 'mp4_h264' && renderJob.artifactUrl ? (
                <div
                  className="rounded-lg overflow-hidden"
                  style={{
                    background: '#000000',
                    border: '1px solid var(--vac-hairline, rgba(255, 255, 255, 0.08))',
                  }}
                >
                  <video
                    controls
                    playsInline
                    preload="metadata"
                    src={renderJob.artifactUrl}
                    data-testid="export-playback-video"
                    className="w-full max-h-[220px] block object-contain"
                  />
                </div>
              ) : renderJob.preset === 'prores_422_hq' ? (
                <div
                  className="p-3 rounded-lg flex flex-col sm:flex-row sm:items-center justify-between gap-3"
                  style={{
                    background: 'rgba(13, 14, 17, 0.6)',
                    border: '1px solid var(--vac-hairline, rgba(255, 255, 255, 0.08))',
                  }}
                >
                  <div className="min-w-0 space-y-1">
                    <div className="flex items-center gap-1.5">
                      <span
                        className="px-1.5 py-0.5 rounded text-[10px] font-mono font-semibold"
                        style={{
                          background: 'rgba(10, 132, 255, 0.2)',
                          color: 'var(--vac-blue, #0A84FF)',
                        }}
                      >
                        PRORES 422 HQ
                      </span>
                      <span className="text-[12px] font-semibold truncate">
                        {t.proresBadgeTitle}
                      </span>
                    </div>
                    <p
                      className="text-[11px]"
                      style={{ color: 'var(--vac-text-secondary, #98989D)' }}
                    >
                      {t.proresBrowserHint}
                    </p>
                  </div>
                  {renderJob.artifactUrl && (
                    <a
                      href={renderJob.artifactUrl}
                      download
                      className="h-8 px-3 rounded-lg inline-flex items-center justify-center gap-1.5 text-[11.5px] font-semibold transition-opacity hover:opacity-90 shrink-0"
                      style={{
                        background: 'var(--vac-blue, #0A84FF)',
                        color: '#FFFFFF',
                      }}
                    >
                      <Download className="w-3.5 h-3.5" />
                      <span>{t.downloadMaster}</span>
                    </a>
                  )}
                </div>
              ) : null}

              {/* Artifact Metadata Summary */}
              <div
                data-testid="export-artifact-info"
                className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[11px] font-mono px-2.5 py-2 rounded-lg"
                style={{
                  background: 'rgba(13, 14, 17, 0.55)',
                  border: '1px solid var(--vac-hairline, rgba(255, 255, 255, 0.08))',
                  color: 'var(--vac-text-secondary, #98989D)',
                  fontVariantNumeric: 'tabular-nums',
                }}
              >
                <span style={{ color: 'var(--vac-text-primary, #F5F5F7)' }}>
                  {artifactCodecText}
                </span>
                <span>·</span>
                <span>{formatFileSize(renderJob.fileSizeBytes)}</span>
                <span>·</span>
                <span>{formatDuration(renderJob.durationSec)}</span>
                <span>·</span>
                <span style={{ color: 'var(--vac-green, #30D158)' }}>
                  {artifactLufsText}
                </span>
              </div>

              {/* Output Path & Copy Button */}
              {renderJob.outputPath && (
                <div className="flex items-center justify-between gap-2">
                  <div
                    title={renderJob.outputPath}
                    className="text-[11px] font-mono truncate min-w-0 flex-1 px-2 py-1 rounded-md"
                    style={{
                      background: 'rgba(13, 14, 17, 0.45)',
                      color: 'var(--vac-text-secondary, #98989D)',
                    }}
                  >
                    {renderJob.outputPath}
                  </div>
                  <button
                    type="button"
                    data-testid="export-copy-path-btn"
                    onClick={handleCopyPath}
                    className="h-7 px-2.5 rounded-lg inline-flex items-center gap-1.5 text-[11px] font-medium transition-colors shrink-0"
                    style={{
                      background: 'var(--vac-bg-elevated-2, #242833)',
                      border: '1px solid var(--vac-hairline-strong, rgba(255, 255, 255, 0.14))',
                      color: copiedPath
                        ? 'var(--vac-green, #30D158)'
                        : 'var(--vac-text-primary, #F5F5F7)',
                    }}
                  >
                    <svg
                      viewBox="0 0 24 24"
                      fill="none"
                      stroke="currentColor"
                      strokeWidth="2"
                      strokeLinecap="round"
                      strokeLinejoin="round"
                      className="w-3 h-3"
                    >
                      {copiedPath ? (
                        <polyline points="20 6 9 17 4 12" />
                      ) : (
                        <>
                          <rect width="14" height="14" x="8" y="8" rx="2" ry="2" />
                          <path d="M4 16c-1.1 0-2-.9-2-2V4c0-1.1.9-2 2-2h10c1.1 0 2 .9 2 2" />
                        </>
                      )}
                    </svg>
                    <span>{copiedPath ? t.copiedOutputPath : t.copyOutputPath}</span>
                  </button>
                </div>
              )}
            </div>
          )}
        </div>

        {/* Footer Actions */}
        <div
          className="px-5 py-3.5 flex flex-wrap items-center justify-between gap-2 shrink-0"
          style={{
            background: 'rgba(13, 14, 17, 0.55)',
            borderTop: '1px solid var(--vac-hairline, rgba(255, 255, 255, 0.08))',
          }}
        >
          <button
            type="button"
            data-testid="preflight-rerun-btn"
            disabled={isRunning || isRenderActive}
            onClick={onRerunPreflight}
            className="h-8 px-3 rounded-lg flex items-center gap-1.5 text-[12px] font-medium transition-colors"
            style={{
              background: 'var(--vac-bg-elevated, #1C1F26)',
              border: '1px solid var(--vac-hairline-strong, rgba(255, 255, 255, 0.14))',
              color: 'var(--vac-text-primary, #F5F5F7)',
              opacity: isRunning || isRenderActive ? 0.55 : 1,
              cursor: isRunning || isRenderActive ? 'not-allowed' : 'pointer',
            }}
          >
            <RefreshCw className={`w-3.5 h-3.5 ${isRunning ? 'animate-spin' : ''}`} />
            <span>{isRunning ? t.rerunning : t.rerunPreflight}</span>
          </button>

          <div className="flex items-center gap-2">
            {isRenderActive && renderJob && (
              <button
                type="button"
                data-testid="export-cancel-btn"
                onClick={() => onCancelExport?.(renderJob.jobId)}
                className="h-8 px-3 rounded-lg flex items-center gap-1.5 text-[12px] font-semibold transition-opacity hover:opacity-90"
                style={{
                  background: 'rgba(255, 69, 58, 0.16)',
                  border: '1px solid rgba(255, 69, 58, 0.42)',
                  color: 'var(--vac-red, #FF453A)',
                }}
              >
                <X className="w-3.5 h-3.5" />
                <span>{t.cancelExport}</span>
              </button>
            )}

            <button
              type="button"
              data-testid="export-start-btn"
              disabled={startButtonDisabled}
              onClick={() => onStartExport?.(activePreset)}
              className="h-8 px-3.5 rounded-lg flex items-center gap-1.5 text-[12px] font-semibold transition-opacity"
              style={{
                background: startButtonDisabled
                  ? 'rgba(10, 132, 255, 0.32)'
                  : 'var(--vac-blue, #0A84FF)',
                border: '1px solid rgba(255, 255, 255, 0.14)',
                color: startButtonDisabled ? 'rgba(255, 255, 255, 0.55)' : '#FFFFFF',
                cursor: startButtonDisabled ? 'not-allowed' : 'pointer',
              }}
            >
              <Play className="w-3 h-3" />
              <span>{isRenderActive ? t.startingExport : t.startExport}</span>
            </button>

            <button
              type="button"
              data-testid="preflight-close-btn"
              onClick={onClose}
              className="h-8 px-3.5 rounded-lg text-[12px] font-medium transition-opacity hover:opacity-90"
              style={{
                background: 'var(--vac-bg-elevated, #1C1F26)',
                border: '1px solid var(--vac-hairline-strong, rgba(255, 255, 255, 0.14))',
                color: 'var(--vac-text-primary, #F5F5F7)',
              }}
            >
              {t.close}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};
