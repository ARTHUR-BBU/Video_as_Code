import React, { useState, useMemo } from 'react';
import {
  Activity,
  Layers,
  Sparkles,
  Code2,
  CheckCircle2,
  AlertTriangle,
} from '../icons';
import { AntiSlopHudPanel, type StudioLocale } from '../hud/AntiSlopHudPanel';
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
import type { RigidTimelineMotionIR } from '../timeline/RigidTimeline';
import type { SceneTrackDisplayItem } from '../timeline/tracks/ScenesTrack';

export type InspectorTabId = 'hud' | 'inspector' | 'ai' | 'code';

export interface RightInspectorDrawerProps {
  /** Controlled active tab (defaults to 'hud' if uncontrolled so M4 HUD stays visible on boot). */
  activeTab?: InspectorTabId;
  onChangeTab?: (tab: InspectorTabId) => void;
  /** Controlled collapse state for the 320px Antigravity right sidebar. */
  collapsed?: boolean;
  onToggleCollapse?: () => void;
  locale?: StudioLocale;
  /** MotionIR & playback state for Inspector + live Code tabs. */
  motionIR: RigidTimelineMotionIR;
  selectedSceneId?: string | null;
  onSelectScene?: (sceneId: string) => void;
  currentFrame: number;
  fps?: number;
  resolution?: { width: number; height: number };
  /** Anti-Slop HUD telemetry props. */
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
  className?: string;
}

const COPY = {
  zh: {
    tabs: {
      hud: '门禁',
      inspector: '属性',
      ai: 'AI 导演',
      code: '源码',
    },
    collapseTooltip: '收起右侧检视器',
    expandTooltip: '展开右侧检视器',
    inspectorTitle: '分镜属性检视',
    sceneSelector: '当前分镜',
    noScene: '未选中任何分镜',
    sceneId: '场景 ID',
    sourceFile: '源码映射',
    frameRange: '帧区间',
    duration: '持续时长',
    ownership: 'AST 托管权',
    managedLabel: 'MDZ · 可视化双向同步',
    opaqueLabel: '🔒 OPAQUE_USER_CODE',
    opaqueHint: '受保护的命令式动态表达式，GUI 写入已自动拦截。',
    transition: '入场转场',
    transitionNone: '硬切 (Cut)',
    compositionMeta: '合成规格',
    resolution: '分辨率',
    frameRate: '帧率 / BPM',
    totalFrames: '总帧数',
    designTokens: '设计令牌',
    aiTitle: 'Antigravity AI 导演',
    aiBadge: 'M5 预览',
    aiLead: '基于 MotionIR 语义树与 Anti-Slop 实时门禁的智能编排助手。',
    aiGateHealthy: '当前所有硬门禁（HB17 / HB18 / HB19）均已通过，可以安全渲染导出。',
    aiGateBlocked: '检测到阻断门禁，点击下方快捷操作即可一键应用物理参数修复。',
    aiQuickActions: '快捷编排动作',
    aiFixOvershoot: '修复弹簧超调',
    aiFixOvershootDone: '弹簧阻尼已达临界无超调',
    aiInspectFullness: '诊断画面饱满度 (HB12)',
    aiViewCode: '实时检视 MotionIR TSX',
    aiAppliedNotice: (c: number) => `已应用临界阻尼 c = ${c}，HB17 超调已清除。`,
    aiRoadmapTitle: 'M6 完整 Copilot 路线图',
    aiRoadmapItems: [
      '自然语言 AST 安全分镜重构（零破坏用户手写代码）',
      '基于 Earshot 节拍网格的自动卡点与 J-Cut 抢拍',
      '多 Agent 视觉审查闭环与一键出片',
    ],
    codeTitle: '实时源码映射',
    codeReadonly: '只读 · 实时同步',
    codeCopy: '复制',
    codeCopied: '已复制',
  },
  en: {
    tabs: {
      hud: 'HUD',
      inspector: 'Inspector',
      ai: 'AI',
      code: 'Code',
    },
    collapseTooltip: 'Collapse Right Inspector',
    expandTooltip: 'Expand Right Inspector',
    inspectorTitle: 'Scene Inspector',
    sceneSelector: 'Active Scene',
    noScene: 'No scene selected',
    sceneId: 'Scene ID',
    sourceFile: 'Source File',
    frameRange: 'Frame Range',
    duration: 'Duration',
    ownership: 'AST Ownership',
    managedLabel: 'MDZ · Bidirectional Sync',
    opaqueLabel: '🔒 OPAQUE_USER_CODE',
    opaqueHint: 'Protected imperative expression; GUI write-back is safely blocked.',
    transition: 'Transition In',
    transitionNone: 'Hard Cut',
    compositionMeta: 'Composition Spec',
    resolution: 'Resolution',
    frameRate: 'FPS / BPM',
    totalFrames: 'Total Frames',
    designTokens: 'Design Tokens',
    aiTitle: 'Antigravity AI Director',
    aiBadge: 'M5 Preview',
    aiLead: 'Semantic MotionIR & Anti-Slop telemetry copilot for deterministic motion design.',
    aiGateHealthy: 'All hard gates (HB17 / HB18 / HB19) are clear for deterministic export.',
    aiGateBlocked: 'Blocking gate detected. Trigger a one-click physical fix below.',
    aiQuickActions: 'Quick Actions',
    aiFixOvershoot: 'Fix spring overshoot',
    aiFixOvershootDone: 'Spring critically damped (zero overshoot)',
    aiInspectFullness: 'Inspect Bento fullness (HB12)',
    aiViewCode: 'Inspect live MotionIR TSX',
    aiAppliedNotice: (c: number) => `Applied critical damping c = ${c}; HB17 cleared.`,
    aiRoadmapTitle: 'M6 Full Copilot Roadmap',
    aiRoadmapItems: [
      'Natural-language AST-safe scene refactoring (zero user-code clobber)',
      'Beat-locked auto-retime with Earshot J-Cut anticipation',
      'Multi-agent visual critique loop & one-click mastering',
    ],
    codeTitle: 'Live Code Preview',
    codeReadonly: 'Read-only · Live IR',
    codeCopy: 'Copy',
    codeCopied: 'Copied',
  },
} as const;

function isSceneOpaque(scene: SceneTrackDisplayItem): boolean {
  return (
    scene.ownership === 'OPAQUE_USER_CODE' ||
    scene.isReadOnly === true ||
    scene.durationEditable === false
  );
}

function buildLiveTsxPreview(
  motionIR: RigidTimelineMotionIR,
  springParams: SpringTelemetryParams,
  fps: number,
  resolution: { width: number; height: number }
): string {
  const scenes = motionIR.tracks.scenes;
  const totalFrames = motionIR.meta.totalDurationFrames;
  const lines: string[] = [
    `// @vac-motion-ir v${motionIR.version} · ${motionIR.meta.projectId}`,
    `import { Composition, Sequence, spring } from 'remotion';`,
    ``,
    `export const SPRING_CONFIG = {`,
    `  damping: ${springParams.damping},`,
    `  stiffness: ${springParams.stiffness},`,
    `  mass: ${springParams.mass},`,
    `};`,
    ``,
    `export const ${motionIR.meta.compositionName} = () => (`,
    `  <Composition`,
    `    id="${motionIR.meta.projectId}"`,
    `    width={${resolution.width}}`,
    `    height={${resolution.height}}`,
    `    fps={${fps}}`,
    `    durationInFrames={${totalFrames}}`,
    `  >`,
  ];

  for (const scene of scenes) {
    const opaque = isSceneOpaque(scene);
    lines.push(
      `    {/* ${opaque ? '🔒 OPAQUE_USER_CODE (read-only)' : 'MDZ · MANAGED_DECLARATIVE'} · ${scene.id} */}`
    );
    lines.push(
      `    <Sequence name="${scene.name}" from={${scene.startFrame}} durationInFrames={${scene.durationFrames}}>`
    );
    lines.push(`      {/* source: ${scene.sourceFile} */}`);
    if (scene.transitionIn) {
      lines.push(
        `      {/* transitionIn: ${scene.transitionIn.type} (${scene.transitionIn.durationFrames}f) */}`
      );
    }
    lines.push(`    </Sequence>`);
  }

  lines.push(`  </Composition>`);
  lines.push(`);`);
  return lines.join('\n');
}

function highlightCodeLine(line: string): React.ReactNode {
  const trimmed = line.trim();
  if (trimmed.startsWith('//') || trimmed.startsWith('{/*')) {
    return <span className="text-white/35 italic">{line}</span>;
  }

  const tokens = line.split(
    /(\b(?:import|from|export|const|return)\b|"[^"]*"|'[^']*'|\b\d+(?:\.\d+)?\b|<\/?[A-Z][A-Za-z0-9]*)/g
  );

  return tokens.map((tok, i) => {
    if (!tok) return null;
    if (/^(import|from|export|const|return)$/.test(tok)) {
      return (
        <span key={i} style={{ color: '#FF7AB2' }}>
          {tok}
        </span>
      );
    }
    if (/^["'].*["']$/.test(tok)) {
      return (
        <span key={i} style={{ color: '#30D158' }}>
          {tok}
        </span>
      );
    }
    if (/^\d+(?:\.\d+)?$/.test(tok)) {
      return (
        <span key={i} style={{ color: '#FFD60A' }}>
          {tok}
        </span>
      );
    }
    if (/^<\/?[A-Z]/.test(tok)) {
      return (
        <span key={i} style={{ color: '#64D2FF' }}>
          {tok}
        </span>
      );
    }
    return (
      <span key={i} className="text-white/85">
        {tok}
      </span>
    );
  });
}

export const RightInspectorDrawer: React.FC<RightInspectorDrawerProps> = ({
  activeTab: controlledTab,
  onChangeTab,
  collapsed = false,
  onToggleCollapse,
  locale = 'zh',
  motionIR,
  selectedSceneId,
  onSelectScene,
  currentFrame,
  fps,
  resolution = { width: 1920, height: 1080 },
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
  className = '',
}) => {
  const t = COPY[locale];
  const [internalTab, setInternalTab] = useState<InspectorTabId>('hud');
  const [internalSceneId, setInternalSceneId] = useState<string | null>(null);
  const [codeFormat, setCodeFormat] = useState<'tsx' | 'ir'>('tsx');
  const [copiedCode, setCopiedCode] = useState(false);
  const [aiStatusNote, setAiStatusNote] = useState<string | null>(null);

  const activeTab = controlledTab ?? internalTab;
  const effectiveFps = fps ?? motionIR.meta.fps ?? 60;

  const setTab = (next: InspectorTabId) => {
    if (onChangeTab) {
      onChangeTab(next);
    } else {
      setInternalTab(next);
    }
  };

  const scenes = motionIR.tracks.scenes;
  const activeScene: SceneTrackDisplayItem | null = useMemo(() => {
    const requestedId = selectedSceneId ?? internalSceneId;
    if (requestedId) {
      const found = scenes.find((s) => s.id === requestedId);
      if (found) return found;
    }
    const atPlayhead = scenes.find(
      (s) =>
        currentFrame >= s.startFrame &&
        currentFrame < s.startFrame + Math.max(1, s.durationFrames)
    );
    return atPlayhead ?? scenes[0] ?? null;
  }, [scenes, selectedSceneId, internalSceneId, currentFrame]);

  const handleSelectScene = (sceneId: string) => {
    setInternalSceneId(sceneId);
    onSelectScene?.(sceneId);
  };

  const liveCodeText = useMemo(() => {
    if (codeFormat === 'ir') {
      return JSON.stringify(
        {
          version: motionIR.version,
          meta: motionIR.meta,
          springParams: {
            damping: springParams.damping,
            stiffness: springParams.stiffness,
            mass: springParams.mass,
          },
          scenes: motionIR.tracks.scenes.map((s) => ({
            id: s.id,
            name: s.name,
            startFrame: s.startFrame,
            durationFrames: s.durationFrames,
            ownership: isSceneOpaque(s) ? 'OPAQUE_USER_CODE' : 'MANAGED_DECLARATIVE',
          })),
        },
        null,
        2
      );
    }
    return buildLiveTsxPreview(motionIR, springParams, effectiveFps, resolution);
  }, [codeFormat, motionIR, springParams, effectiveFps, resolution]);

  const handleCopyCode = () => {
    if (typeof navigator !== 'undefined' && navigator.clipboard?.writeText) {
      void navigator.clipboard.writeText(liveCodeText).catch(() => undefined);
    }
    setCopiedCode(true);
    setTimeout(() => setCopiedCode(false), 1500);
  };

  const handleAiFixDamping = () => {
    onApplyDampingFix();
    setAiStatusNote(t.aiAppliedNotice(dampingSuggestion));
  };

  const blockerCount = (hb17.violated ? 1 : 0) + (hb18.violated ? 1 : 0);

  const cardStyle: React.CSSProperties = {
    backgroundColor: 'var(--vac-bg-elevated, #1C1F26)',
    borderColor: 'var(--vac-border-hairline, rgba(255, 255, 255, 0.08))',
  };

  const insetStyle: React.CSSProperties = {
    backgroundColor: 'var(--vac-bg-surface, #14161B)',
    borderColor: 'var(--vac-border-hairline, rgba(255, 255, 255, 0.08))',
  };

  const tabItems: Array<{
    id: InspectorTabId;
    label: string;
    testId: string;
    Icon: React.FC<{ className?: string; style?: React.CSSProperties }>;
  }> = [
    { id: 'hud', label: t.tabs.hud, testId: 'inspector-tab-hud', Icon: Activity },
    { id: 'inspector', label: t.tabs.inspector, testId: 'inspector-tab-inspector', Icon: Layers },
    { id: 'ai', label: t.tabs.ai, testId: 'inspector-tab-ai', Icon: Sparkles },
    { id: 'code', label: t.tabs.code, testId: 'inspector-tab-code', Icon: Code2 },
  ];

  if (collapsed) {
    return (
      <aside
        data-testid="right-inspector-drawer"
        data-collapsed="true"
        style={{
          backgroundColor: 'var(--vac-bg-surface, #14161B)',
          borderColor: 'var(--vac-border-hairline, rgba(255, 255, 255, 0.08))',
        }}
        className={`w-11 border-l flex flex-col items-center py-2.5 gap-2 shrink-0 ${className}`.trim()}
      >
        {onToggleCollapse && (
          <button
            type="button"
            onClick={onToggleCollapse}
            title={t.expandTooltip}
            className="w-7 h-7 rounded-lg flex items-center justify-center text-white/60 hover:text-white hover:bg-white/10 transition-colors cursor-pointer font-mono text-xs"
          >
            ‹
          </button>
        )}
        {tabItems.map(({ id, label, testId, Icon }) => {
          const isActive = activeTab === id;
          return (
            <button
              key={id}
              type="button"
              data-testid={testId}
              title={label}
              onClick={() => {
                setTab(id);
                onToggleCollapse?.();
              }}
              style={
                isActive
                  ? {
                      backgroundColor: 'rgba(10, 132, 255, 0.18)',
                      color: '#0A84FF',
                    }
                  : undefined
              }
              className="w-7 h-7 rounded-lg flex items-center justify-center text-white/50 hover:text-white/90 hover:bg-white/5 transition-colors cursor-pointer"
            >
              <Icon className="w-3.5 h-3.5" />
            </button>
          );
        })}
      </aside>
    );
  }

  const activeSceneOpaque = activeScene ? isSceneOpaque(activeScene) : false;

  return (
    <aside
      data-testid="right-inspector-drawer"
      data-collapsed="false"
      style={{
        backgroundColor: 'var(--vac-bg-surface, #14161B)',
        borderColor: 'var(--vac-border-hairline, rgba(255, 255, 255, 0.08))',
      }}
      className={`w-[340px] border-l flex flex-col shrink-0 min-h-0 ${className}`.trim()}
    >
      {/* Segmented Top Tab Bar */}
      <div
        style={{ borderColor: 'var(--vac-border-hairline, rgba(255, 255, 255, 0.08))' }}
        className="px-2.5 py-2 border-b flex items-center gap-1.5 shrink-0"
      >
        <div
          style={{
            backgroundColor: 'var(--vac-bg-elevated, #1C1F26)',
            borderColor: 'var(--vac-border-hairline, rgba(255, 255, 255, 0.08))',
          }}
          className="flex-1 flex items-center gap-0.5 p-0.5 rounded-lg border"
        >
          {tabItems.map(({ id, label, testId, Icon }) => {
            const isActive = activeTab === id;
            const showDot = id === 'hud' && blockerCount > 0;
            return (
              <button
                key={id}
                type="button"
                data-testid={testId}
                data-active={isActive ? 'true' : 'false'}
                onClick={() => setTab(id)}
                style={
                  isActive
                    ? {
                        backgroundColor: 'rgba(255, 255, 255, 0.11)',
                        color: '#FFFFFF',
                      }
                    : undefined
                }
                className={`relative flex-1 flex items-center justify-center gap-1 py-1.5 px-1.5 rounded-md text-[11px] font-medium whitespace-nowrap transition-colors cursor-pointer ${
                  isActive ? 'shadow-sm' : 'text-white/55 hover:text-white/85'
                }`}
              >
                <Icon
                  className="w-3 h-3 shrink-0"
                  style={
                    isActive
                      ? { color: id === 'hud' && blockerCount > 0 ? '#FF453A' : '#0A84FF' }
                      : undefined
                  }
                />
                <span className="whitespace-nowrap">{label}</span>
                {showDot && (
                  <span
                    className="w-1.5 h-1.5 rounded-full shrink-0"
                    style={{ backgroundColor: '#FF453A' }}
                  />
                )}
              </button>
            );
          })}
        </div>

        {onToggleCollapse && (
          <button
            type="button"
            onClick={onToggleCollapse}
            title={t.collapseTooltip}
            className="w-7 h-7 rounded-lg flex items-center justify-center text-white/45 hover:text-white hover:bg-white/10 transition-colors cursor-pointer font-mono text-xs shrink-0"
          >
            ›
          </button>
        )}
      </div>

      {/* Tab Body */}
      <div className="flex-1 min-h-0 overflow-hidden flex flex-col">
        {activeTab === 'hud' && (
          <AntiSlopHudPanel
            embedded
            locale={locale}
            hudSnapshot={hudSnapshot}
            hb17={hb17}
            hb12={hb12}
            hb18={hb18}
            exportLocked={exportLocked}
            dampingSuggestion={dampingSuggestion}
            springParams={springParams}
            onApplyDampingFix={onApplyDampingFix}
            onChangeSpringParams={onChangeSpringParams}
            earshotMetrics={earshotMetrics}
          />
        )}

        {activeTab === 'inspector' && (
          <div className="flex-1 overflow-y-auto p-3 space-y-3 text-xs">
            <div className="flex items-center justify-between">
              <span className="text-[12px] font-semibold text-white/95">
                {t.inspectorTitle}
              </span>
              <span className="text-[10px] font-mono tabular-nums text-white/45">
                {scenes.length} scenes
              </span>
            </div>

            {/* Scene Picker Chips */}
            {scenes.length > 0 && (
              <div className="flex flex-wrap gap-1.5">
                {scenes.map((scene) => {
                  const selected = activeScene?.id === scene.id;
                  const opaque = isSceneOpaque(scene);
                  return (
                    <button
                      key={scene.id}
                      type="button"
                      onClick={() => handleSelectScene(scene.id)}
                      style={
                        selected
                          ? {
                              backgroundColor: 'rgba(10, 132, 255, 0.18)',
                              borderColor: 'rgba(10, 132, 255, 0.5)',
                              color: '#FFFFFF',
                            }
                          : cardStyle
                      }
                      className="px-2 py-1 rounded-lg border text-[10px] font-mono transition-colors cursor-pointer text-white/70 hover:text-white"
                    >
                      {opaque ? '🔒 ' : ''}
                      {scene.id}
                    </button>
                  );
                })}
              </div>
            )}

            {/* Selected Scene Details */}
            {activeScene ? (
              <div style={cardStyle} className="p-3 rounded-xl border space-y-2.5">
                <div className="space-y-0.5">
                  <div className="text-[12px] font-semibold text-white/95 leading-snug">
                    {activeScene.name}
                  </div>
                  <div className="text-[10px] font-mono text-white/45 break-all">
                    {activeScene.sourceFile}
                  </div>
                </div>

                {/* Ownership Badge */}
                <div
                  style={
                    activeSceneOpaque
                      ? {
                          backgroundColor: 'rgba(255, 214, 10, 0.10)',
                          borderColor: 'rgba(255, 214, 10, 0.35)',
                        }
                      : {
                          backgroundColor: 'rgba(48, 209, 88, 0.10)',
                          borderColor: 'rgba(48, 209, 88, 0.30)',
                        }
                  }
                  className="p-2 rounded-lg border space-y-1"
                >
                  <div className="flex items-center justify-between text-[10px]">
                    <span className="text-white/55">{t.ownership}</span>
                    <span
                      style={{ color: activeSceneOpaque ? '#FFD60A' : '#30D158' }}
                      className="font-mono font-semibold"
                    >
                      {activeSceneOpaque ? t.opaqueLabel : t.managedLabel}
                    </span>
                  </div>
                  {activeSceneOpaque && (
                    <div className="text-[10px] text-[#FFE066]/90 leading-snug">
                      {activeScene.opaqueReason || activeScene.lockReason || t.opaqueHint}
                    </div>
                  )}
                </div>

                {/* Timing Grid */}
                <div className="grid grid-cols-2 gap-1.5 font-mono tabular-nums text-[10px]">
                  <div style={insetStyle} className="p-2 rounded-lg border">
                    <div className="text-white/45 text-[9px] font-sans">{t.sceneId}</div>
                    <div className="text-white/90 font-semibold mt-0.5">{activeScene.id}</div>
                  </div>
                  <div style={insetStyle} className="p-2 rounded-lg border">
                    <div className="text-white/45 text-[9px] font-sans">{t.frameRange}</div>
                    <div className="text-white/90 font-semibold mt-0.5">
                      F{activeScene.startFrame} → F
                      {activeScene.startFrame + activeScene.durationFrames}
                    </div>
                  </div>
                  <div style={insetStyle} className="p-2 rounded-lg border">
                    <div className="text-white/45 text-[9px] font-sans">{t.duration}</div>
                    <div style={{ color: '#0A84FF' }} className="font-semibold mt-0.5">
                      {activeScene.durationFrames}f (
                      {(activeScene.durationFrames / Math.max(1, effectiveFps)).toFixed(2)}s)
                    </div>
                  </div>
                  <div style={insetStyle} className="p-2 rounded-lg border">
                    <div className="text-white/45 text-[9px] font-sans">{t.transition}</div>
                    <div className="text-white/90 font-semibold mt-0.5 truncate">
                      {activeScene.transitionIn
                        ? `${activeScene.transitionIn.type} (${activeScene.transitionIn.durationFrames}f)`
                        : t.transitionNone}
                    </div>
                  </div>
                </div>
              </div>
            ) : (
              <div style={cardStyle} className="p-4 rounded-xl border text-center text-white/45">
                {t.noScene}
              </div>
            )}

            {/* Composition & Design Tokens */}
            <div style={cardStyle} className="p-3 rounded-xl border space-y-2">
              <div className="text-[11px] font-semibold text-white/85">
                {t.compositionMeta}
              </div>
              <div className="grid grid-cols-2 gap-1.5 font-mono tabular-nums text-[10px]">
                <div style={insetStyle} className="p-2 rounded-lg border">
                  <div className="text-white/45 text-[9px] font-sans">{t.resolution}</div>
                  <div className="text-white/90 font-semibold mt-0.5">
                    {resolution.width} × {resolution.height}
                  </div>
                </div>
                <div style={insetStyle} className="p-2 rounded-lg border">
                  <div className="text-white/45 text-[9px] font-sans">{t.frameRate}</div>
                  <div className="text-white/90 font-semibold mt-0.5">
                    {effectiveFps} fps · {motionIR.meta.bpm} BPM
                  </div>
                </div>
              </div>
              <div
                style={insetStyle}
                className="p-2 rounded-lg border flex items-center justify-between text-[10px] font-mono tabular-nums"
              >
                <span className="text-white/45 font-sans">{t.totalFrames}</span>
                <span className="text-white/90 font-semibold">
                  {motionIR.meta.totalDurationFrames}f (
                  {(motionIR.meta.totalDurationFrames / Math.max(1, effectiveFps)).toFixed(1)}s)
                </span>
              </div>
              <div className="pt-1 space-y-1">
                <div className="text-[10px] text-white/45">{t.designTokens}</div>
                <div className="flex items-center gap-2 text-[10px] font-mono">
                  <span
                    style={insetStyle}
                    className="inline-flex items-center gap-1.5 px-2 py-1 rounded-md border text-white/80"
                  >
                    <span
                      className="w-2.5 h-2.5 rounded-full border border-white/20"
                      style={{ backgroundColor: motionIR.designTokens.groundColor }}
                    />
                    {motionIR.designTokens.groundColor}
                  </span>
                  <span
                    style={insetStyle}
                    className="inline-flex items-center gap-1.5 px-2 py-1 rounded-md border text-white/80"
                  >
                    <span
                      className="w-2.5 h-2.5 rounded-full border border-white/20"
                      style={{ backgroundColor: motionIR.designTokens.accentColor }}
                    />
                    {motionIR.designTokens.accentColor}
                  </span>
                </div>
              </div>
            </div>
          </div>
        )}

        {activeTab === 'ai' && (
          <div className="flex-1 overflow-y-auto p-3 space-y-3 text-xs">
            {/* Antigravity AI Director Header Card */}
            <div
              style={{
                background:
                  'linear-gradient(135deg, rgba(10, 132, 255, 0.14) 0%, rgba(100, 210, 255, 0.05) 100%)',
                borderColor: 'rgba(10, 132, 255, 0.30)',
              }}
              className="p-3 rounded-xl border space-y-2"
            >
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-1.5">
                  <Sparkles className="w-4 h-4 shrink-0" style={{ color: '#0A84FF' }} />
                  <span className="text-[12px] font-semibold text-white/95">
                    {t.aiTitle}
                  </span>
                </div>
                <span
                  style={{
                    backgroundColor: 'rgba(10, 132, 255, 0.20)',
                    color: '#64D2FF',
                    borderColor: 'rgba(100, 210, 255, 0.35)',
                  }}
                  className="text-[10px] font-mono px-2 py-0.5 rounded-full border"
                >
                  {t.aiBadge}
                </span>
              </div>
              <p className="text-[11px] text-white/65 leading-relaxed">{t.aiLead}</p>

              {/* Live Gate Context Pill */}
              <div
                style={insetStyle}
                className="p-2 rounded-lg border flex items-start gap-2 text-[10px] leading-snug"
              >
                {exportLocked ? (
                  <AlertTriangle
                    className="w-3.5 h-3.5 shrink-0 mt-0.5"
                    style={{ color: '#FF453A' }}
                  />
                ) : (
                  <CheckCircle2
                    className="w-3.5 h-3.5 shrink-0 mt-0.5"
                    style={{ color: '#30D158' }}
                  />
                )}
                <span className="text-white/80">
                  {exportLocked ? t.aiGateBlocked : t.aiGateHealthy}
                </span>
              </div>
            </div>

            {/* Quick Action Chips */}
            <div className="space-y-2">
              <div className="text-[10px] font-semibold uppercase tracking-wider text-white/45">
                {t.aiQuickActions}
              </div>

              <button
                type="button"
                data-testid="ai-quick-fix-damping"
                onClick={handleAiFixDamping}
                style={
                  hb17.violated
                    ? {
                        backgroundColor: 'rgba(255, 69, 58, 0.14)',
                        borderColor: 'rgba(255, 69, 58, 0.42)',
                      }
                    : cardStyle
                }
                className="w-full text-left p-2.5 rounded-xl border transition-colors hover:border-white/25 cursor-pointer flex items-center justify-between gap-2"
              >
                <div className="min-w-0">
                  <div className="text-[11px] font-semibold text-white/95">
                    {t.aiFixOvershoot}
                  </div>
                  <div className="text-[10px] font-mono tabular-nums text-white/50 mt-0.5">
                    {hb17.violated
                      ? `c=${springParams.damping} → c=${dampingSuggestion}`
                      : t.aiFixOvershootDone}
                  </div>
                </div>
                <span
                  style={{
                    color: hb17.violated ? '#FF453A' : '#30D158',
                  }}
                  className="text-[10px] font-mono font-bold shrink-0"
                >
                  {hb17.violated ? 'FIX' : 'OK'}
                </span>
              </button>

              <button
                type="button"
                onClick={() => setTab('hud')}
                style={cardStyle}
                className="w-full text-left p-2.5 rounded-xl border transition-colors hover:border-white/25 cursor-pointer flex items-center justify-between gap-2"
              >
                <span className="text-[11px] text-white/85">{t.aiInspectFullness}</span>
                <span className="text-[10px] font-mono tabular-nums text-white/50">
                  {hb12.occupancyPercent.toFixed(1)}%
                </span>
              </button>

              <button
                type="button"
                onClick={() => setTab('code')}
                style={cardStyle}
                className="w-full text-left p-2.5 rounded-xl border transition-colors hover:border-white/25 cursor-pointer flex items-center justify-between gap-2"
              >
                <span className="text-[11px] text-white/85">{t.aiViewCode}</span>
                <span className="text-[10px] font-mono text-[#0A84FF]">TSX ›</span>
              </button>

              {aiStatusNote && (
                <div
                  style={{
                    backgroundColor: 'rgba(48, 209, 88, 0.10)',
                    borderColor: 'rgba(48, 209, 88, 0.30)',
                    color: '#30D158',
                  }}
                  className="px-2.5 py-1.5 rounded-lg border text-[10px] font-mono"
                >
                  {aiStatusNote}
                </div>
              )}
            </div>

            {/* M6 Full Copilot Roadmap Note */}
            <div style={cardStyle} className="p-3 rounded-xl border space-y-2">
              <div className="text-[11px] font-semibold text-white/85">
                {t.aiRoadmapTitle}
              </div>
              <ul className="space-y-1.5 text-[10px] text-white/55 leading-snug">
                {t.aiRoadmapItems.map((item, idx) => (
                  <li key={idx} className="flex items-start gap-1.5">
                    <span style={{ color: '#0A84FF' }} className="font-mono">
                      •
                    </span>
                    <span>{item}</span>
                  </li>
                ))}
              </ul>
            </div>
          </div>
        )}

        {activeTab === 'code' && (
          <div className="flex-1 min-h-0 flex flex-col p-3 space-y-2 text-xs">
            <div className="flex items-center justify-between gap-2 shrink-0">
              <div className="min-w-0">
                <div className="text-[12px] font-semibold text-white/95 truncate">
                  {t.codeTitle}
                </div>
                <div className="text-[10px] text-white/45">{t.codeReadonly}</div>
              </div>
              <div className="flex items-center gap-1 shrink-0">
                <div
                  style={cardStyle}
                  className="flex rounded-md border p-0.5 font-mono text-[10px]"
                >
                  <button
                    type="button"
                    onClick={() => setCodeFormat('tsx')}
                    className={`px-1.5 py-0.5 rounded cursor-pointer transition-colors ${
                      codeFormat === 'tsx'
                        ? 'bg-white/15 text-white'
                        : 'text-white/50 hover:text-white/80'
                    }`}
                  >
                    TSX
                  </button>
                  <button
                    type="button"
                    onClick={() => setCodeFormat('ir')}
                    className={`px-1.5 py-0.5 rounded cursor-pointer transition-colors ${
                      codeFormat === 'ir'
                        ? 'bg-white/15 text-white'
                        : 'text-white/50 hover:text-white/80'
                    }`}
                  >
                    IR
                  </button>
                </div>
                <button
                  type="button"
                  onClick={handleCopyCode}
                  style={cardStyle}
                  className="px-2 py-1 rounded-md border text-[10px] font-mono text-white/75 hover:text-white hover:border-white/25 transition-colors cursor-pointer"
                >
                  {copiedCode ? t.codeCopied : t.codeCopy}
                </button>
              </div>
            </div>

            <div
              data-testid="inspector-live-code-preview"
              style={insetStyle}
              className="flex-1 min-h-0 overflow-auto rounded-xl border p-2.5 font-mono text-[10.5px] leading-relaxed select-text"
            >
              {liveCodeText.split('\n').map((line, idx) => (
                <div key={idx} className="flex gap-2.5 whitespace-pre">
                  <span className="w-5 text-right text-white/25 select-none tabular-nums shrink-0">
                    {idx + 1}
                  </span>
                  <span className="min-w-0">{highlightCodeLine(line)}</span>
                </div>
              ))}
            </div>
          </div>
        )}
      </div>
    </aside>
  );
};
