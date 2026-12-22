import React from 'react';
import {
  FolderTree,
  LayoutGrid,
  Volume2,
  Search,
  Lock,
  Film,
  ShieldCheck,
  Sparkles,
} from '../icons';
import type { SceneTrackItem } from '../../models/motion_ir';

export type LeftRailTab = 'explorer' | 'armory' | 'earshot';

export interface ArmoryTemplateCard {
  id: string;
  title: string;
  category?: string;
  tags?: string[];
  engine?: string;
  description?: string;
}

export interface WorkspaceProjectOption {
  id: string;
  name: string;
  engine?: string;
}

export interface LeftActivityDrawerProps {
  isOpen: boolean;
  activeTab: LeftRailTab;
  onSelectTab: (tab: LeftRailTab) => void;
  onToggleOpen?: () => void;
  scenes: SceneTrackItem[];
  currentFrame?: number;
  onSelectSceneFrame: (frame: number, sceneId?: string) => void;
  resolutionLabel?: string;
  fps?: number;
  astSyncStatus?: 'CLEAN' | 'DIRTY' | 'SYNCING' | 'LOCKED';
  projectName?: string;
  projects?: WorkspaceProjectOption[];
  activeProjectId?: string | null;
  onSelectProject?: (projectId: string) => void;
  onCreateProject?: () => void;
  isCreatingProject?: boolean;
  templates: ArmoryTemplateCard[];
  templateTotal?: number | null;
  templateQuery: string;
  onTemplateQueryChange: (query: string) => void;
  onSelectTemplate: (template: ArmoryTemplateCard) => void;
  templateDryRunStatus?: string | null;
  daemonConnected?: boolean;
  earshotSlot?: React.ReactNode;
  locale?: 'en' | 'zh';
}

const COPY = {
  en: {
    railExplorer: 'Explorer',
    railArmory: 'Template Armory',
    railEarshot: 'Earshot Sound Bank',
    explorerHeader: 'PROJECT EXPLORER',
    scenesSection: 'SCENES TREE',
    assetsFooterHeader: 'PROJECT SPEC',
    resolutionLabel: 'Resolution',
    framerateLabel: 'Frame Rate',
    astGuardLabel: 'AST Guard',
    armoryHeader: 'TEMPLATE ARMORY',
    searchPlaceholder: 'Search templates...',
    noTemplatesConnected: 'No matching templates.',
    noTemplatesOffline: 'Connect daemon to browse template armory.',
    earshotHeader: 'EARSHOT SOUND BANK',
    earshotEmpty: 'Earshot sound bank panel not mounted.',
    framesSuffix: 'f',
    mdzBadge: 'MDZ',
    opaqueBadge: '🔒 OPAQUE',
    clickToSeek: 'Click to seek playhead to scene start',
    projectSelectLabel: 'Workspace Project',
    builtinProjectOption: 'Built-in Demo',
    newProjectBtn: '+ New',
    creatingProjectBtn: '...',
    newProjectTitle: 'Create new disk workspace project',
  },
  zh: {
    railExplorer: '项目资源管理器',
    railArmory: '模板军火库',
    railEarshot: 'Earshot 音效库',
    explorerHeader: '项目资源管理器',
    scenesSection: '分镜场景树',
    assetsFooterHeader: '工程规格',
    resolutionLabel: '分辨率',
    framerateLabel: '帧率',
    astGuardLabel: 'AST 守卫',
    armoryHeader: '模板军火库',
    searchPlaceholder: '搜索模板...',
    noTemplatesConnected: '未找到匹配的模板。',
    noTemplatesOffline: '连接守护进程后浏览模板军火库。',
    earshotHeader: 'EARSHOT 音效库',
    earshotEmpty: 'Earshot 音效库面板尚未挂载。',
    framesSuffix: '帧',
    mdzBadge: 'MDZ',
    opaqueBadge: '🔒 OPAQUE',
    clickToSeek: '点击跳转播放头至该场景起始帧',
    projectSelectLabel: '工作区工程',
    builtinProjectOption: '内置示例工程',
    newProjectBtn: '+ 新建',
    creatingProjectBtn: '...',
    newProjectTitle: '新建磁盘工作区工程',
  },
} as const;

function getBasename(filePath: string): string {
  const parts = filePath.split(/[\\/]/);
  return parts[parts.length - 1] || filePath;
}

export const LeftActivityDrawer: React.FC<LeftActivityDrawerProps> = ({
  isOpen,
  activeTab,
  onSelectTab,
  onToggleOpen,
  scenes,
  currentFrame = 0,
  onSelectSceneFrame,
  resolutionLabel = '1920×1080',
  fps = 60,
  astSyncStatus = 'CLEAN',
  projectName,
  projects = [],
  activeProjectId = null,
  onSelectProject,
  onCreateProject,
  isCreatingProject = false,
  templates,
  templateTotal = null,
  templateQuery,
  onTemplateQueryChange,
  onSelectTemplate,
  templateDryRunStatus = null,
  daemonConnected = true,
  earshotSlot,
  locale = 'en',
}) => {
  const t = COPY[locale];

  const railItems: Array<{
    id: LeftRailTab;
    label: string;
    testId: string;
    Icon: React.FC<{ className?: string }>;
  }> = [
    { id: 'explorer', label: t.railExplorer, testId: 'rail-tab-explorer', Icon: FolderTree },
    { id: 'armory', label: t.railArmory, testId: 'rail-tab-armory', Icon: LayoutGrid },
    { id: 'earshot', label: t.railEarshot, testId: 'rail-tab-earshot', Icon: Volume2 },
  ];

  const handleRailClick = (tab: LeftRailTab) => {
    if (!isOpen && onToggleOpen) {
      onSelectTab(tab);
      onToggleOpen();
      return;
    }
    if (isOpen && activeTab === tab && onToggleOpen) {
      onToggleOpen();
      return;
    }
    onSelectTab(tab);
  };

  const astColor =
    astSyncStatus === 'CLEAN'
      ? 'var(--vac-green, #30D158)'
      : astSyncStatus === 'LOCKED'
        ? 'var(--vac-amber, #FFD60A)'
        : astSyncStatus === 'SYNCING'
          ? 'var(--vac-blue, #0A84FF)'
          : 'var(--vac-red, #FF453A)';

  return (
    <aside
      data-testid="left-activity-drawer"
      data-drawer-open={String(isOpen)}
      className="flex h-full shrink-0 select-none overflow-hidden"
      style={{
        background: 'var(--vac-bg-surface, #14161B)',
        borderRight: '1px solid var(--vac-hairline, rgba(255, 255, 255, 0.08))',
        color: 'var(--vac-text-primary, #F5F5F7)',
      }}
    >
      {/* 44px Apple / Antigravity Vertical Activity Rail */}
      <nav
        aria-label="Activity Rail"
        className="w-[44px] shrink-0 flex flex-col items-center py-2.5 gap-2"
        style={{
          background: 'var(--vac-bg-obsidian, #0D0E11)',
          borderRight: isOpen
            ? '1px solid var(--vac-hairline, rgba(255, 255, 255, 0.08))'
            : 'none',
        }}
      >
        {railItems.map(({ id, label, testId, Icon }) => {
          const isActive = isOpen && activeTab === id;
          return (
            <button
              key={id}
              type="button"
              data-testid={testId}
              title={label}
              aria-label={label}
              aria-pressed={isActive}
              onClick={() => handleRailClick(id)}
              className="relative w-8 h-8 rounded-lg flex items-center justify-center transition-colors"
              style={{
                background: isActive ? 'rgba(10, 132, 255, 0.16)' : 'transparent',
                color: isActive
                  ? 'var(--vac-blue, #0A84FF)'
                  : 'var(--vac-text-secondary, #98989D)',
                border: isActive
                  ? '1px solid rgba(10, 132, 255, 0.35)'
                  : '1px solid transparent',
              }}
            >
              {isActive && (
                <span
                  className="absolute -left-[6px] top-1.5 bottom-1.5 w-[2px] rounded-r"
                  style={{ background: 'var(--vac-blue, #0A84FF)' }}
                />
              )}
              <Icon className="w-4 h-4" />
              {id === 'earshot' && <span className="sr-only">Earshot</span>}
            </button>
          );
        })}
      </nav>

      {/* 256px Expanded Drawer Content */}
      {isOpen && (
        <div className="w-[256px] shrink-0 flex flex-col h-full min-w-0 overflow-hidden">
          {activeTab === 'explorer' && (
            <>
              <div
                className="h-9 px-3 flex items-center justify-between shrink-0"
                style={{
                  borderBottom: '1px solid var(--vac-hairline, rgba(255, 255, 255, 0.08))',
                }}
              >
                <span
                  className="text-[11px] font-semibold tracking-[0.06em] uppercase truncate"
                  style={{ color: 'var(--vac-text-secondary, #98989D)' }}
                >
                  {t.explorerHeader}
                </span>
                {projectName && (
                  <span
                    className="text-[10px] font-mono truncate max-w-[96px]"
                    style={{ color: 'var(--vac-text-tertiary, #636366)' }}
                    title={projectName}
                  >
                    {projectName}
                  </span>
                )}
              </div>

              {/* M6 Real Disk Workspace Project Switcher & New Project Bar */}
              <div
                className="px-2.5 py-2 flex items-center gap-1.5 shrink-0 min-w-0"
                style={{
                  background: 'var(--vac-bg-obsidian, #0D0E11)',
                  borderBottom: '1px solid var(--vac-hairline, rgba(255, 255, 255, 0.08))',
                }}
              >
                <select
                  data-testid="project-switcher-select"
                  aria-label={t.projectSelectLabel}
                  value={activeProjectId ?? '__builtin__'}
                  onChange={(e) => onSelectProject?.(e.target.value)}
                  className="flex-1 min-w-0 h-7 px-2 rounded-md text-[11px] font-mono truncate focus:outline-none cursor-pointer"
                  style={{
                    background: 'var(--vac-bg-elevated, #1C1F26)',
                    border: '1px solid var(--vac-hairline, rgba(255, 255, 255, 0.12))',
                    color: 'var(--vac-text-primary, #F5F5F7)',
                  }}
                >
                  <option value="__builtin__">{t.builtinProjectOption}</option>
                  {projects.map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.name}
                    </option>
                  ))}
                </select>
                <button
                  type="button"
                  data-testid="project-create-btn"
                  disabled={!daemonConnected || isCreatingProject}
                  onClick={() => onCreateProject?.()}
                  title={t.newProjectTitle}
                  className="h-7 px-2 rounded-md text-[10.5px] font-semibold shrink-0 whitespace-nowrap transition-opacity cursor-pointer disabled:opacity-45 disabled:cursor-not-allowed"
                  style={{
                    background: 'rgba(10, 132, 255, 0.16)',
                    border: '1px solid rgba(10, 132, 255, 0.35)',
                    color: 'var(--vac-blue, #0A84FF)',
                  }}
                >
                  {isCreatingProject ? t.creatingProjectBtn : t.newProjectBtn}
                </button>
              </div>

              {/* Scenes Tree */}
              <div className="flex-1 overflow-y-auto p-2.5 space-y-2 min-h-0">
                <div
                  className="px-1 flex items-center justify-between text-[10.5px] font-semibold tracking-[0.06em] uppercase"
                  style={{ color: 'var(--vac-text-tertiary, #636366)' }}
                >
                  <span>{t.scenesSection}</span>
                  <span style={{ fontVariantNumeric: 'tabular-nums' }}>{scenes.length}</span>
                </div>

                <div className="space-y-1.5">
                  {scenes.map((scene) => {
                    const isOpaque = scene.ownership === 'OPAQUE_USER_CODE';
                    const isCurrent =
                      currentFrame >= scene.startFrame &&
                      currentFrame < scene.startFrame + Math.max(1, scene.durationFrames);

                    return (
                      <button
                        key={scene.id}
                        type="button"
                        data-testid={`explorer-scene-${scene.id}`}
                        onClick={() => onSelectSceneFrame(scene.startFrame, scene.id)}
                        title={t.clickToSeek}
                        className="w-full text-left p-2 rounded-lg transition-colors flex flex-col gap-1"
                        style={{
                          background: isCurrent
                            ? 'rgba(10, 132, 255, 0.14)'
                            : 'var(--vac-bg-elevated, #1C1F26)',
                          border: isCurrent
                            ? '1px solid rgba(10, 132, 255, 0.45)'
                            : '1px solid var(--vac-hairline, rgba(255, 255, 255, 0.08))',
                        }}
                      >
                        <div className="flex items-center justify-between gap-1.5 min-w-0">
                          <div className="flex items-center gap-1.5 min-w-0">
                            {isOpaque ? (
                              <Lock
                                className="w-3 h-3 shrink-0"
                                style={{ color: 'var(--vac-amber, #FFD60A)' }}
                              />
                            ) : (
                              <Film
                                className="w-3 h-3 shrink-0"
                                style={{ color: 'var(--vac-blue, #0A84FF)' }}
                              />
                            )}
                            <span
                              className="text-[12px] font-medium truncate"
                              style={{ color: 'var(--vac-text-primary, #F5F5F7)' }}
                            >
                              {scene.name}
                            </span>
                          </div>
                          <span
                            className="px-1.5 py-0.5 rounded text-[9.5px] font-mono font-semibold shrink-0"
                            style={
                              isOpaque
                                ? {
                                    background: 'rgba(255, 214, 10, 0.15)',
                                    border: '1px solid rgba(255, 214, 10, 0.35)',
                                    color: 'var(--vac-amber, #FFD60A)',
                                  }
                                : {
                                    background: 'rgba(48, 209, 88, 0.14)',
                                    border: '1px solid rgba(48, 209, 88, 0.3)',
                                    color: 'var(--vac-green, #30D158)',
                                  }
                            }
                          >
                            {isOpaque ? t.opaqueBadge : t.mdzBadge}
                          </span>
                        </div>

                        <div
                          className="flex items-center justify-between text-[10.5px] font-mono min-w-0"
                          style={{
                            color: 'var(--vac-text-secondary, #98989D)',
                            fontVariantNumeric: 'tabular-nums',
                          }}
                        >
                          <span className="truncate">{getBasename(scene.sourceFile)}</span>
                          <span className="shrink-0 ml-2">
                            F{scene.startFrame} · {scene.durationFrames}
                            {t.framesSuffix}
                          </span>
                        </div>
                      </button>
                    );
                  })}
                </div>
              </div>

              {/* Project Assets / Spec Metadata Footer */}
              <div
                className="p-2.5 shrink-0 space-y-1.5"
                style={{
                  background: 'var(--vac-bg-obsidian, #0D0E11)',
                  borderTop: '1px solid var(--vac-hairline, rgba(255, 255, 255, 0.08))',
                }}
              >
                <div
                  className="text-[10px] font-semibold tracking-[0.06em] uppercase flex items-center gap-1.5"
                  style={{ color: 'var(--vac-text-tertiary, #636366)' }}
                >
                  <ShieldCheck className="w-3 h-3" />
                  <span>{t.assetsFooterHeader}</span>
                </div>
                <div
                  className="grid grid-cols-3 gap-1.5 text-[10.5px] font-mono"
                  style={{ fontVariantNumeric: 'tabular-nums' }}
                >
                  <div
                    className="px-1.5 py-1 rounded"
                    style={{
                      background: 'var(--vac-bg-elevated, #1C1F26)',
                      border: '1px solid var(--vac-hairline, rgba(255, 255, 255, 0.08))',
                    }}
                  >
                    <div
                      className="text-[9px] uppercase"
                      style={{ color: 'var(--vac-text-tertiary, #636366)' }}
                    >
                      {t.resolutionLabel}
                    </div>
                    <div style={{ color: 'var(--vac-text-primary, #F5F5F7)' }}>
                      {resolutionLabel}
                    </div>
                  </div>
                  <div
                    className="px-1.5 py-1 rounded"
                    style={{
                      background: 'var(--vac-bg-elevated, #1C1F26)',
                      border: '1px solid var(--vac-hairline, rgba(255, 255, 255, 0.08))',
                    }}
                  >
                    <div
                      className="text-[9px] uppercase"
                      style={{ color: 'var(--vac-text-tertiary, #636366)' }}
                    >
                      {t.framerateLabel}
                    </div>
                    <div style={{ color: 'var(--vac-text-primary, #F5F5F7)' }}>{fps} fps</div>
                  </div>
                  <div
                    className="px-1.5 py-1 rounded"
                    style={{
                      background: 'var(--vac-bg-elevated, #1C1F26)',
                      border: '1px solid var(--vac-hairline, rgba(255, 255, 255, 0.08))',
                    }}
                  >
                    <div
                      className="text-[9px] uppercase"
                      style={{ color: 'var(--vac-text-tertiary, #636366)' }}
                    >
                      {t.astGuardLabel}
                    </div>
                    <div style={{ color: astColor, fontWeight: 600 }}>{astSyncStatus}</div>
                  </div>
                </div>
              </div>
            </>
          )}

          {activeTab === 'armory' && (
            <>
              <div
                className="h-9 px-3 flex items-center justify-between shrink-0"
                style={{
                  borderBottom: '1px solid var(--vac-hairline, rgba(255, 255, 255, 0.08))',
                }}
              >
                <span
                  className="text-[11px] font-semibold tracking-[0.06em] uppercase truncate"
                  style={{ color: 'var(--vac-text-secondary, #98989D)' }}
                >
                  {t.armoryHeader}
                </span>
                <span
                  className="text-[10.5px] font-mono px-1.5 py-0.5 rounded"
                  style={{
                    background: 'var(--vac-bg-elevated, #1C1F26)',
                    color: 'var(--vac-text-secondary, #98989D)',
                    fontVariantNumeric: 'tabular-nums',
                  }}
                >
                  {templateTotal ?? templates.length}
                </span>
              </div>

              <div className="p-2.5 space-y-2 flex-1 flex flex-col min-h-0">
                {/* Search Input */}
                <div className="relative shrink-0">
                  <Search
                    className="w-3.5 h-3.5 absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none"
                    style={{ color: 'var(--vac-text-tertiary, #636366)' }}
                  />
                  <input
                    type="text"
                    data-testid="armory-search-input"
                    value={templateQuery}
                    onChange={(e) => onTemplateQueryChange(e.target.value)}
                    placeholder={t.searchPlaceholder}
                    className="w-full h-7 pl-8 pr-2.5 rounded-lg text-[12px] focus:outline-none transition-colors"
                    style={{
                      background: 'var(--vac-bg-obsidian, #0D0E11)',
                      border: '1px solid var(--vac-hairline, rgba(255, 255, 255, 0.08))',
                      color: 'var(--vac-text-primary, #F5F5F7)',
                    }}
                  />
                </div>

                {templateDryRunStatus && (
                  <div
                    className="px-2 py-1 rounded-md text-[10.5px] font-mono truncate shrink-0"
                    style={{
                      background: 'rgba(48, 209, 88, 0.12)',
                      border: '1px solid rgba(48, 209, 88, 0.3)',
                      color: 'var(--vac-green, #30D158)',
                    }}
                    title={templateDryRunStatus}
                  >
                    {templateDryRunStatus}
                  </div>
                )}

                {/* Template Cards */}
                <div className="flex-1 overflow-y-auto space-y-1.5 min-h-0">
                  {templates.length === 0 ? (
                    <div
                      className="text-[11.5px] py-4 text-center px-2"
                      style={{ color: 'var(--vac-text-tertiary, #636366)' }}
                    >
                      {daemonConnected ? t.noTemplatesConnected : t.noTemplatesOffline}
                    </div>
                  ) : (
                    templates.map((tpl) => (
                      <button
                        key={tpl.id}
                        type="button"
                        data-testid={`armory-template-${tpl.id}`}
                        onClick={() => onSelectTemplate(tpl)}
                        className="w-full text-left p-2 rounded-lg transition-colors flex flex-col gap-1 hover:brightness-110"
                        style={{
                          background: 'var(--vac-bg-elevated, #1C1F26)',
                          border: '1px solid var(--vac-hairline, rgba(255, 255, 255, 0.08))',
                        }}
                      >
                        <div className="flex items-center justify-between gap-1.5 min-w-0">
                          <span
                            className="text-[12px] font-medium truncate"
                            style={{ color: 'var(--vac-text-primary, #F5F5F7)' }}
                          >
                            {tpl.title}
                          </span>
                          <Sparkles
                            className="w-3 h-3 shrink-0"
                            style={{ color: 'var(--vac-blue, #0A84FF)' }}
                          />
                        </div>
                        <div
                          className="text-[10.5px] font-mono truncate"
                          style={{ color: 'var(--vac-text-tertiary, #636366)' }}
                        >
                          {tpl.id}
                        </div>
                        {tpl.tags && tpl.tags.length > 0 && (
                          <div className="flex flex-wrap gap-1 pt-0.5">
                            {tpl.tags.slice(0, 3).map((tag) => (
                              <span
                                key={tag}
                                className="px-1.5 py-0.5 rounded text-[9.5px]"
                                style={{
                                  background: 'var(--vac-bg-obsidian, #0D0E11)',
                                  color: 'var(--vac-text-secondary, #98989D)',
                                }}
                              >
                                {tag}
                              </span>
                            ))}
                          </div>
                        )}
                      </button>
                    ))
                  )}
                </div>
              </div>
            </>
          )}

          {activeTab === 'earshot' && (
            <>
              <div
                className="h-9 px-3 flex items-center justify-between shrink-0"
                style={{
                  borderBottom: '1px solid var(--vac-hairline, rgba(255, 255, 255, 0.08))',
                }}
              >
                <span
                  className="text-[11px] font-semibold tracking-[0.06em] uppercase truncate"
                  style={{ color: 'var(--vac-text-secondary, #98989D)' }}
                >
                  {t.earshotHeader}
                </span>
                <span
                  className="text-[10px] font-mono"
                  style={{ color: 'var(--vac-green, #30D158)' }}
                >
                  -14.0 LUFS
                </span>
              </div>

              <div className="flex-1 overflow-y-auto min-h-0">
                {earshotSlot ? (
                  earshotSlot
                ) : (
                  <div
                    className="p-4 text-[12px] text-center"
                    style={{ color: 'var(--vac-text-tertiary, #636366)' }}
                  >
                    {t.earshotEmpty}
                  </div>
                )}
              </div>
            </>
          )}
        </div>
      )}
    </aside>
  );
};
