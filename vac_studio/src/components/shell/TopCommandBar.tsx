import React from 'react';
import {
  PanelLeft,
  PanelRight,
  Columns2,
  Clock,
  Download,
  Lock,
  RefreshCw,
  AlertTriangle,
} from 'lucide-react';

export type VacEngineId = 'remotion' | 'hyperframes' | 'motion2code';
export type VacLocale = 'en' | 'zh';

export interface TopCommandBarProps {
  projectName: string;
  totalFrames: number;
  fps: number;
  activeEngine: VacEngineId;
  onChangeEngine: (engine: VacEngineId) => void;
  showSplitDiff: boolean;
  onToggleSplitDiff: () => void;
  deltaMs?: number;
  clockLabel?: string;
  leftDrawerOpen: boolean;
  onToggleLeftDrawer: () => void;
  rightDrawerOpen: boolean;
  onToggleRightDrawer: () => void;
  exportLocked: boolean;
  isRendering?: boolean;
  renderStatus?: string | null;
  onRenderClick: () => void;
  onOpenPreflight?: () => void;
  connState?: 'CONNECTED' | 'CONNECTING' | 'DISCONNECTED' | 'RECONNECTING' | string;
  daemonPort?: number | null;
  probing?: boolean;
  onRetryDiscovery?: () => void;
  locale?: VacLocale;
  onChangeLocale?: (locale: VacLocale) => void;
}

const COPY = {
  en: {
    leftDrawerTooltip: 'Toggle Left Drawer (Ctrl+B)',
    rightDrawerTooltip: 'Toggle Right Panel (Ctrl+Alt+B)',
    engineRemotion: 'Remotion',
    engineHyperframes: 'HyperFrames',
    engineVector: 'Vector/SVG',
    splitDiff: 'Split Diff',
    splitDiffTooltip: 'Toggle Split Diff & Pixel Heatmap',
    exportVideo: 'Export',
    exportLocked: 'Locked',
    preflightRunning: 'Preflight...',
    exportLockedTooltip: 'Export locked by Anti-Slop Gate violation',
    exportReadyTooltip: 'Run Pre-Flight Gate & Export Video',
    probing: 'Probing...',
    offline: 'Offline',
    retryDaemon: 'Daemon offline — click to retry discovery',
    connectedPrefix: 'Port',
    framesUnit: 'f',
  },
  zh: {
    leftDrawerTooltip: '折叠/展开左侧栏 (Ctrl+B)',
    rightDrawerTooltip: '折叠/展开右侧栏 (Ctrl+Alt+B)',
    engineRemotion: 'Remotion',
    engineHyperframes: 'HyperFrames',
    engineVector: '矢量/SVG',
    splitDiff: '对比视图',
    splitDiffTooltip: '切换分屏对比与像素差异热图',
    exportVideo: '导出视频',
    exportLocked: '已锁定',
    preflightRunning: '预检中...',
    exportLockedTooltip: '触发反廉价门禁阻断，请先修复违规项',
    exportReadyTooltip: '执行导出预检并开始渲染',
    probing: '探测中...',
    offline: '离线',
    retryDaemon: '守护进程离线 — 点击重试探测',
    connectedPrefix: '端口',
    framesUnit: '帧',
  },
} as const;

export const TopCommandBar: React.FC<TopCommandBarProps> = ({
  projectName,
  totalFrames,
  fps,
  activeEngine,
  onChangeEngine,
  showSplitDiff,
  onToggleSplitDiff,
  deltaMs = 0,
  clockLabel = 'WebAudio',
  leftDrawerOpen,
  onToggleLeftDrawer,
  rightDrawerOpen,
  onToggleRightDrawer,
  exportLocked,
  isRendering = false,
  renderStatus = null,
  onRenderClick,
  onOpenPreflight,
  connState,
  daemonPort = null,
  probing = false,
  onRetryDiscovery,
  locale = 'en',
  onChangeLocale,
}) => {
  const t = COPY[locale];
  const formattedDelta = Number.isFinite(deltaMs) ? `${deltaMs.toFixed(2)}ms` : '0.00ms';

  const engines: Array<{ id: VacEngineId; label: string; testId: string }> = [
    { id: 'remotion', label: t.engineRemotion, testId: 'engine-tab-remotion' },
    { id: 'hyperframes', label: t.engineHyperframes, testId: 'engine-tab-hyperframes' },
    { id: 'motion2code', label: t.engineVector, testId: 'engine-tab-motion2code' },
  ];

  const isStatusReady = Boolean(renderStatus && renderStatus.startsWith('READY'));
  const isStatusBlocked = Boolean(
    renderStatus && (renderStatus.startsWith('BLOCKED') || renderStatus.startsWith('ERR'))
  );

  return (
    <header
      data-testid="vac-top-command-bar"
      className="h-12 min-h-[48px] shrink-0 w-full flex items-center justify-between gap-2 px-3 select-none whitespace-nowrap overflow-hidden z-30"
      style={{
        background: 'var(--vac-glass-bg, rgba(20, 22, 27, 0.78))',
        backdropFilter: 'var(--vac-glass-blur, blur(20px))',
        WebkitBackdropFilter: 'var(--vac-glass-blur, blur(20px))',
        borderBottom: '1px solid var(--vac-hairline, rgba(255, 255, 255, 0.08))',
        color: 'var(--vac-text-primary, #F5F5F7)',
      }}
    >
      {/* Left Cluster: macOS Traffic Dots + Left Drawer Toggle + Brand + Project Pill */}
      <div className="flex items-center gap-2 min-w-0 shrink-0">
        <div className="flex items-center gap-1.5 mr-0.5 shrink-0" aria-hidden="true">
          <span className="w-2.5 h-2.5 rounded-full bg-[#FF5F56]/90" />
          <span className="w-2.5 h-2.5 rounded-full bg-[#FFBD2E]/90" />
          <span className="w-2.5 h-2.5 rounded-full bg-[#27C93F]/90" />
        </div>

        <button
          type="button"
          data-testid="left-drawer-toggle"
          onClick={onToggleLeftDrawer}
          title={t.leftDrawerTooltip}
          aria-pressed={leftDrawerOpen}
          className="w-7 h-7 rounded-md flex items-center justify-center transition-colors shrink-0"
          style={{
            background: leftDrawerOpen ? 'rgba(255, 255, 255, 0.08)' : 'transparent',
            border: '1px solid var(--vac-hairline, rgba(255, 255, 255, 0.08))',
            color: leftDrawerOpen
              ? 'var(--vac-text-primary, #F5F5F7)'
              : 'var(--vac-text-secondary, #98989D)',
          }}
        >
          <PanelLeft className="w-3.5 h-3.5" />
        </button>

        <div className="flex items-center gap-1.5 shrink-0">
          <div
            className="w-5 h-5 rounded-md flex items-center justify-center text-[11px] font-bold tracking-tight"
            style={{
              background: 'var(--vac-blue, #0A84FF)',
              color: '#FFFFFF',
            }}
          >
            V
          </div>
          <span className="text-[13px] font-semibold tracking-tight hidden xl:inline">
            VAC Studio
          </span>
        </div>

        {/* Project Pill */}
        <div
          className="h-7 px-2.5 rounded-full flex items-center gap-1.5 text-[12px] min-w-0 max-w-[190px] 2xl:max-w-[260px]"
          style={{
            background: 'var(--vac-bg-elevated, #1C1F26)',
            border: '1px solid var(--vac-hairline, rgba(255, 255, 255, 0.08))',
          }}
          title={`${projectName} · ${totalFrames}f · ${fps} fps`}
        >
          <span
            className="w-1.5 h-1.5 rounded-full shrink-0"
            style={{ background: 'var(--vac-amber, #FFD60A)' }}
          />
          <span className="font-medium truncate">{projectName}</span>
          <span
            className="text-[11px] font-mono shrink-0"
            style={{
              color: 'var(--vac-text-tertiary, #636366)',
              fontVariantNumeric: 'tabular-nums',
            }}
          >
            {totalFrames}
            {t.framesUnit}·{fps}fps
          </span>
        </div>
      </div>

      {/* Center Cluster: Segmented Engine Switcher + Split Diff Toggle + Master Clock Pill */}
      <div className="flex items-center gap-2 shrink-0">
        <div
          role="tablist"
          aria-label="Render Engine"
          className="h-7 p-0.5 rounded-lg flex items-center gap-0.5 text-[11.5px]"
          style={{
            background: 'var(--vac-bg-obsidian, #0D0E11)',
            border: '1px solid var(--vac-hairline, rgba(255, 255, 255, 0.08))',
          }}
        >
          {engines.map((eng) => {
            const active = activeEngine === eng.id;
            return (
              <button
                key={eng.id}
                type="button"
                role="tab"
                aria-selected={active}
                data-testid={eng.testId}
                onClick={() => onChangeEngine(eng.id)}
                className="h-6 px-2 rounded-md font-medium transition-colors"
                style={{
                  background: active ? 'var(--vac-blue, #0A84FF)' : 'transparent',
                  color: active ? '#FFFFFF' : 'var(--vac-text-secondary, #98989D)',
                }}
              >
                {eng.label}
                {eng.id === 'motion2code' && <span className="sr-only"> motion2code</span>}
              </button>
            );
          })}
        </div>

        {/* Split Diff Toggle Pill */}
        <button
          type="button"
          data-testid="vac-split-diff-toggle"
          aria-pressed={showSplitDiff}
          onClick={onToggleSplitDiff}
          title={t.splitDiffTooltip}
          className="h-7 px-2.5 rounded-full flex items-center gap-1.5 text-[11.5px] font-medium transition-colors shrink-0"
          style={{
            background: showSplitDiff
              ? 'rgba(10, 132, 255, 0.18)'
              : 'var(--vac-bg-elevated, #1C1F26)',
            border: showSplitDiff
              ? '1px solid var(--vac-blue, #0A84FF)'
              : '1px solid var(--vac-hairline, rgba(255, 255, 255, 0.08))',
            color: showSplitDiff
              ? 'var(--vac-blue, #0A84FF)'
              : 'var(--vac-text-secondary, #98989D)',
          }}
        >
          <Columns2 className="w-3.5 h-3.5 shrink-0" />
          <span>{t.splitDiff}</span>
        </button>

        {/* Live Master Clock Sync Pill */}
        <div
          className="h-7 px-2.5 rounded-full flex items-center gap-1.5 text-[11px] font-mono shrink-0"
          style={{
            background: 'var(--vac-bg-elevated, #1C1F26)',
            border: '1px solid var(--vac-hairline, rgba(255, 255, 255, 0.08))',
            fontVariantNumeric: 'tabular-nums',
          }}
          title={`${clockLabel} Master Clock · Δ ${formattedDelta}`}
        >
          <Clock
            className="w-3 h-3 shrink-0"
            style={{ color: 'var(--vac-green, #30D158)' }}
          />
          <span style={{ color: 'var(--vac-text-secondary, #98989D)' }}>{clockLabel}</span>
          <span style={{ color: 'var(--vac-text-tertiary, #636366)' }}>·</span>
          <span style={{ color: 'var(--vac-green, #30D158)', fontWeight: 600 }}>
            {formattedDelta}
          </span>
        </div>
      </div>

      {/* Right Cluster: Optional Daemon Status + EN|中文 Toggle + Render Status + Export + Right Drawer Toggle */}
      <div className="flex items-center gap-1.5 shrink-0">
        {connState !== undefined && (
          probing ? (
            <span
              className="h-6 px-2 rounded-full hidden xl:flex items-center gap-1 text-[10.5px] font-mono"
              style={{
                background: 'rgba(255, 214, 10, 0.12)',
                border: '1px solid rgba(255, 214, 10, 0.3)',
                color: 'var(--vac-amber, #FFD60A)',
              }}
            >
              <RefreshCw className="w-2.5 h-2.5 animate-spin" />
              <span>{t.probing}</span>
            </span>
          ) : connState === 'CONNECTED' && daemonPort ? (
            <>
              <span className="sr-only">{`Port ${daemonPort} Connected`}</span>
              <span
                className="h-6 px-2 rounded-full hidden xl:flex items-center gap-1.5 text-[10.5px] font-mono"
                style={{
                  background: 'rgba(48, 209, 88, 0.12)',
                  border: '1px solid rgba(48, 209, 88, 0.28)',
                  color: 'var(--vac-green, #30D158)',
                  fontVariantNumeric: 'tabular-nums',
                }}
                title={`${t.connectedPrefix} ${daemonPort}`}
              >
                <span
                  className="w-1.5 h-1.5 rounded-full"
                  style={{ background: 'var(--vac-green, #30D158)' }}
                />
                <span>:{daemonPort}</span>
              </span>
            </>
          ) : (
            <button
              type="button"
              onClick={onRetryDiscovery}
              title={t.retryDaemon}
              className="h-6 px-2 rounded-full hidden xl:flex items-center gap-1 text-[10.5px] font-mono transition-opacity hover:opacity-90"
              style={{
                background: 'rgba(255, 69, 58, 0.14)',
                border: '1px solid rgba(255, 69, 58, 0.35)',
                color: 'var(--vac-red, #FF453A)',
              }}
            >
              <AlertTriangle className="w-2.5 h-2.5" />
              <span>{t.offline}</span>
            </button>
          )
        )}

        {/* Apple-style Segmented EN | 中文 Toggle */}
        <div
          data-testid="vac-lang-toggle"
          className="h-7 p-0.5 rounded-lg flex items-center gap-0.5 text-[11px] font-medium shrink-0"
          style={{
            background: 'var(--vac-bg-obsidian, #0D0E11)',
            border: '1px solid var(--vac-hairline, rgba(255, 255, 255, 0.08))',
          }}
        >
          <button
            type="button"
            data-testid="lang-btn-en"
            aria-pressed={locale === 'en'}
            onClick={() => onChangeLocale?.('en')}
            className="h-6 px-2 rounded-md transition-colors"
            style={{
              background: locale === 'en' ? 'var(--vac-bg-elevated, #1C1F26)' : 'transparent',
              color:
                locale === 'en'
                  ? 'var(--vac-text-primary, #F5F5F7)'
                  : 'var(--vac-text-secondary, #98989D)',
              border:
                locale === 'en'
                  ? '1px solid var(--vac-hairline-strong, rgba(255, 255, 255, 0.14))'
                  : '1px solid transparent',
            }}
          >
            EN
          </button>
          <button
            type="button"
            data-testid="lang-btn-zh"
            aria-pressed={locale === 'zh'}
            onClick={() => onChangeLocale?.('zh')}
            className="h-6 px-2 rounded-md transition-colors"
            style={{
              background: locale === 'zh' ? 'var(--vac-bg-elevated, #1C1F26)' : 'transparent',
              color:
                locale === 'zh'
                  ? 'var(--vac-text-primary, #F5F5F7)'
                  : 'var(--vac-text-secondary, #98989D)',
              border:
                locale === 'zh'
                  ? '1px solid var(--vac-hairline-strong, rgba(255, 255, 255, 0.14))'
                  : '1px solid transparent',
            }}
          >
            中文
          </button>
        </div>

        {/* Render Status Pill */}
        {renderStatus && (
          <button
            type="button"
            data-testid="vac-render-status"
            onClick={onOpenPreflight}
            className="h-6 px-2 rounded-md text-[10.5px] font-mono max-w-[116px] truncate shrink-0 transition-opacity hover:opacity-90"
            style={{
              background: isStatusReady
                ? 'rgba(48, 209, 88, 0.14)'
                : isStatusBlocked
                  ? 'rgba(255, 69, 58, 0.15)'
                  : 'var(--vac-bg-elevated, #1C1F26)',
              border: isStatusReady
                ? '1px solid rgba(48, 209, 88, 0.35)'
                : isStatusBlocked
                  ? '1px solid rgba(255, 69, 58, 0.35)'
                  : '1px solid var(--vac-hairline, rgba(255, 255, 255, 0.08))',
              color: isStatusReady
                ? 'var(--vac-green, #30D158)'
                : isStatusBlocked
                  ? 'var(--vac-red, #FF453A)'
                  : 'var(--vac-text-secondary, #98989D)',
            }}
            title={renderStatus}
          >
            {renderStatus}
          </button>
        )}

        {/* Export Video CTA */}
        <button
          type="button"
          data-testid="vac-render-btn"
          data-export-locked={String(exportLocked)}
          disabled={exportLocked || isRendering}
          onClick={onRenderClick}
          title={exportLocked ? t.exportLockedTooltip : t.exportReadyTooltip}
          className="h-7 px-3 rounded-lg flex items-center gap-1.5 text-[12px] font-semibold transition-all shrink-0"
          style={
            exportLocked || isRendering
              ? {
                  background: 'rgba(255, 69, 58, 0.15)',
                  border: '1px solid rgba(255, 69, 58, 0.38)',
                  color: 'var(--vac-red, #FF453A)',
                  cursor: 'not-allowed',
                  opacity: 0.85,
                }
              : {
                  background: 'var(--vac-blue, #0A84FF)',
                  border: '1px solid rgba(255, 255, 255, 0.12)',
                  color: '#FFFFFF',
                }
          }
        >
          {exportLocked ? (
            <Lock className="w-3.5 h-3.5 shrink-0" />
          ) : (
            <Download className="w-3.5 h-3.5 shrink-0" />
          )}
          <span>
            {exportLocked ? t.exportLocked : isRendering ? t.preflightRunning : t.exportVideo}
          </span>
        </button>

        {/* Right Drawer Toggle */}
        <button
          type="button"
          data-testid="right-drawer-toggle"
          onClick={onToggleRightDrawer}
          title={t.rightDrawerTooltip}
          aria-pressed={rightDrawerOpen}
          className="w-7 h-7 rounded-md flex items-center justify-center transition-colors shrink-0"
          style={{
            background: rightDrawerOpen ? 'rgba(255, 255, 255, 0.08)' : 'transparent',
            border: '1px solid var(--vac-hairline, rgba(255, 255, 255, 0.08))',
            color: rightDrawerOpen
              ? 'var(--vac-text-primary, #F5F5F7)'
              : 'var(--vac-text-secondary, #98989D)',
          }}
        >
          <PanelRight className="w-3.5 h-3.5" />
        </button>
      </div>
    </header>
  );
};
