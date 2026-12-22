import React, { createContext, useCallback, useContext, useEffect, useMemo, useState } from 'react';

export type StudioLocale = 'zh' | 'en';

export const STUDIO_LANG_STORAGE_KEY = 'vac_studio_lang';
export const DEFAULT_STUDIO_LOCALE: StudioLocale = 'zh';

export type StudioTranslationVars = Record<string, string | number>;

export const STUDIO_TRANSLATIONS: Record<StudioLocale, Record<string, string>> = {
  zh: {
    // ==================== ZONE 1: Top Unified Command Bar ====================
    'top.brand': 'VAC Studio',
    'top.projectSwitcher': '切换项目',
    'top.openProject': '打开项目',
    'top.toggleLeft': '切换左侧资源栏',
    'top.toggleRight': '切换右侧检查器',
    'top.daemonConnected': '已连接',
    'top.daemonConnecting': '连接中...',
    'top.daemonReconnecting': '重连中...',
    'top.daemonDisconnected': '未连接',
    'top.daemonRetry': '重试连接',
    'top.engineRemotion': 'Remotion',
    'top.engineHyperframes': 'HyperFrames',
    'top.engineSvg': '矢量 / SVG',
    'top.engineVector': '矢量沙箱',
    'top.modeStage': '舞台',
    'top.modeSplitDiff': '分屏差异',
    'top.modeCode': '代码',
    'top.splitDiff': '分屏差异',
    'top.splitDiffTitle': '切换分屏差异对比帘与 Turbo 热力图',
    'top.safeGuides': '安全框',
    'top.safeGuidesTitle': '切换 16:9 舞台安全参考线',
    'top.clockPrefix': '音频时钟',
    'top.clockMaster': 'WebAudio 主时钟',
    'top.langLabel': '语言切换',
    'top.langZh': '中文',
    'top.langEn': 'EN',
    'top.gateReady': '门禁就绪',
    'top.gateBlocked': '{count} 项阻断',
    'top.gateWarning': '{count} 项警告',
    'top.exportVideo': '导出视频',
    'top.exportBlocked': '导出已阻断',
    'top.exportRendering': '渲染中...',

    // Scenarios
    'scenario.nominal': '场景：常规全绿通过',
    'scenario.hb17': '场景：HB17 弹簧过冲',
    'scenario.hb12': '场景：HB12 画面稀疏',
    'scenario.hb18': '场景：HB18 死帧阻断',
    'scenario.opaque': '场景：OPAQUE_USER_CODE 锁定',
    'scenario.diff': '场景：分屏差异热力图',

    // ==================== ZONE 2: Left Activity Rail & Drawer ====================
    'left.railExplorer': '资源与场景树',
    'left.railArmory': '动效模板库 (287)',
    'left.railEarshot': 'Earshot BS.1770-4 音频库',
    'left.titleExplorer': '资源 · 场景树',
    'left.badgeExplorer': '{count} 幕',
    'left.titleArmory': '动效模板库',
    'left.badgeArmory': '{count} 个模板',
    'left.titleEarshot': 'Earshot 音频库',
    'left.badgeEarshot': '-14.0 LUFS',
    'left.scenesGroup': '场景列表',
    'left.mdzAst': 'MDZ AST',
    'left.assetsGroup': '工程资产',
    'left.filesGroup': '工作区文件',
    'left.badgeOpaque': '🔒 OPAQUE_USER_CODE',
    'left.badgeManaged': '@vac:managed',
    'left.badgeMdz': 'MDZ',
    'left.specResolution': '分辨率',
    'left.specTimebase': '时基与色域',
    'left.specEngine': '渲染引擎',
    'left.specGuard': 'AST 保护',
    'left.specGuardVal': 'MDZ 已校验',
    'left.engineLabelRemotion': 'Remotion 4.x',
    'left.engineLabelHyperframes': 'HyperFrames HTML',
    'left.engineLabelSvg': 'Vector / SVG IR',
    'left.collapseTooltip': '折叠左侧抽屉 (Ctrl+B)',
    'left.expandTooltip': '展开左侧抽屉 (Ctrl+B)',

    // Template Armory
    'armory.searchPlaceholder': '搜索 287 个 OpenMotion 模板...',
    'armory.catAll': '全部',
    'armory.catKeynote': '发布会',
    'armory.catBento': '网格 Bento',
    'armory.catMetal': '3D 金属',
    'armory.catTypography': '动态排版',
    'armory.dryRunValidate': '干跑校验',
    'armory.assemble': '装配入项目',
    'armory.clickPreview': '{fps} · 点击在舞台预览',
    'armory.previewToast': '正在预览动效模板：{title}',
    'armory.canvasBadge': '模板预览：{title}',
    'armory.empty': '未找到匹配的模板',
    'armory.totalCount': '共 {count} 个模板',

    // Earshot Sound Bank
    'earshot.searchPlaceholder': '搜索 252 个 Earshot 音效生成器...',
    'earshot.integrated': 'BS.1770-4 综合响度',
    'earshot.momentary': '瞬时响度',
    'earshot.hb19Clear': 'HB19 通过',
    'earshot.hb19Blocked': 'HB19 告警',
    'earshot.jcutPreRoll': 'J-Cut 音频提前量',
    'earshot.offsetMs': '心理声学偏移 (offset_ms)',
    'earshot.sidechainDucking': 'Stop-Down Notch 侧链闪避',
    'earshot.audioBank': '音频库 · WEB AUDIO 物理合成',
    'earshot.audition': '试听',
    'earshot.insertCue': '插入音轨',
    'earshot.cueJcutMeta': 'F298 (-33ms) · -9.0 dB 闪避',
    'earshot.cueChimeMeta': 'F480 · 纯五度和声',
    'earshot.unavailable': '当前环境不支持 Web Audio 试听',
    'earshot.toastSubhit': '正在试听 Bronze_SubHit_01 (-14.2 LUFS)',
    'earshot.toastJcut': '正在试听 Keynote_Whoosh_JCut (-33ms 提前 · -9.0 dB 闪避)',
    'earshot.toastChime': '正在试听 Astrolabe_Chime_60fps (纯五度和声)',

    // ==================== ZONE 3A: Center 16:9 Stage & Transport ====================
    'stage.loadingEngine': '正在加载渲染引擎...',
    'stage.engineReady': '引擎就绪',
    'stage.diffRef': '参考基准 · 真实源画面',
    'stage.diffRender': '实时渲染 + TURBO 热力图',
    'stage.diffPass': 'D̄ = {delta} · PASS',
    'stage.diffFail': 'D̄ = {delta} · 偏离',
    'stage.diffCurtainHint': '拖动中间分割线对比像素差异',
    'stage.diffOpacity': '叠加透明度',
    'stage.diffHeatmap': 'Turbo 热力图',
    'stage.jumpStart': '跳至开头 (Home)',
    'stage.jumpEnd': '跳至末尾 (End)',
    'stage.stepBack': '后退 1 帧 (←)',
    'stage.stepForward': '前进 1 帧 (→)',
    'stage.playPause': '播放 / 暂停 (Space)',
    'stage.play': '播放',
    'stage.pause': '暂停',
    'stage.fullscreen': '全屏',
    'stage.exitFullscreen': '退出全屏',
    'stage.aspectRatio': '画幅比例',
    'stage.aspect16_9': '16:9 横屏 (1920×1080)',
    'stage.aspect9_16': '9:16 竖屏 (1080×1920)',
    'stage.aspect1_1': '1:1 方形 (1080×1080)',
    'stage.aspect4_5': '4:5 社媒 (1080×1350)',
    'stage.loop': '循环播放',
    'stage.jumpNext': '跳至下一幕',
    'stage.hb18Banner': '检测到 HB18 静态死帧 ({frames}f > 30f)',
    'stage.backgroundFreeze': '后台标签页已自动冻结同步时钟',

    // ==================== ZONE 3B: Rigid 5-Track Timeline Dock ====================
    'timeline.masterSeq': '主序列时间轴',
    'timeline.dragHint': '拖动 MDZ 片段右边缘以实时同步 TSX 代码',
    'timeline.timecode': 'SMPTE 时间码',
    'timeline.zoom': '缩放',
    'timeline.zoomIn': '放大时间轴',
    'timeline.zoomOut': '缩小时间轴',
    'timeline.bpmSnap': 'BPM 吸附',
    'timeline.laneScenes': '场景轨道 (MDZ)',
    'timeline.laneScenesSub': '{count} 幕 · AST 绑定',
    'timeline.laneFragments': '文本片段',
    'timeline.laneFragmentsSub': '词数与节拍锚点',
    'timeline.laneCarrier': '载体 / 转场',
    'timeline.laneCarrierSub': 'waterfall · rack_focus · zoom',
    'timeline.laneAudio': 'Earshot 音轨',
    'timeline.laneAudioSub': '心理声学偏移 · Notch',
    'timeline.laneGates': '防敷衍门禁轨',
    'timeline.laneGatesSub': 'HB1–HB19 实时遥测',
    'timeline.handleLocked': '已锁定：OPAQUE_USER_CODE',
    'timeline.handleResize': '拖动以调整 durationInFrames',
    'timeline.opaqueToast': '🔒 OPAQUE_USER_CODE — 已阻断时间轴对受保护节点的 AST 修改',
    'timeline.gateHb17Fail': 'HB17 过冲',
    'timeline.gateHb17Pass': 'HB17 通过',
    'timeline.gateHb12Warn': 'HB12 稀疏',
    'timeline.gateHb12Pass': 'HB12 正常',
    'timeline.gateHb18Fail': 'HB18 死帧',
    'timeline.gateHb18Pass': 'HB18 呼吸正常',

    // ==================== ZONE 4: Right Panel (Inspector / HUD / AI / Code) ====================
    'right.tabInspector': '属性检查器',
    'right.tabHud': 'Anti-Slop HUD',
    'right.tabAi': 'AI 导演',
    'right.tabCode': '代码同步',
    'right.collapseTooltip': '折叠右侧面板 (Ctrl+Alt+B)',
    'right.expandTooltip': '展开右侧面板 (Ctrl+Alt+B)',

    // Inspector
    'inspector.title': '节点属性检查器',
    'inspector.empty': '请在时间轴或资源树中选择一个场景、片段或音频节点',
    'inspector.sectionTiming': '时序与节拍',
    'inspector.sectionTransition': '转场与载体',
    'inspector.sectionAudio': '音频与心理声学',
    'inspector.sectionTokens': '设计令牌',
    'inspector.durationFrames': '持续帧数 (durationInFrames)',
    'inspector.startFrame': '起始帧 (from)',
    'inspector.transitionType': '转场类型',
    'inspector.offsetMs': '提前量 (offset_ms)',
    'inspector.bedDb': '铺底电平 (bedDb)',
    'inspector.opaqueNotice': '此节点属于 OPAQUE_USER_CODE，仅支持在实时代码同步页手动编辑。',
    'inspector.managedNotice': '受 @vac:managed 管辖，修改将通过 CST 保真 AST 实时回写。',

    // Anti-Slop HUD
    'hud.verdictBlocked': '导出已阻断 · {count} 项门禁',
    'hud.verdictBlockedScore': '{pass}/4 通过',
    'hud.verdictWarn': 'HB12 画面稀疏警告',
    'hud.verdictWarnScore': '3/4 + 警告',
    'hud.verdictNominal': '全部门禁正常',
    'hud.verdictNominalScore': '4/4 通过',
    'hud.hb17Title': 'HB17 · 弹簧物理曲线',
    'hud.hb17ReadoutPass': '过冲率：{pct}% · 临界阻尼',
    'hud.hb17ReadoutFail': '过冲率：{pct}% · 超出 8.0% 上限',
    'hud.svgLimit': '1.08x 上限',
    'hud.damping': '阻尼系数 (c)',
    'hud.stiffness': '刚度系数 (k)',
    'hud.applyCriticalDamping': '一键应用临界阻尼',
    'hud.hb12Title': 'HB12 · 画面饱满度',
    'hud.hb12Readout': '有效像素占比 {pct}%',
    'hud.hb12Optimal': '优良',
    'hud.hb12Sparse': '稀疏警告',
    'hud.restoreDensity': '一键恢复发布会密度',
    'hud.hb18Title': 'HB18 · 静态死帧门禁',
    'hud.hb18Readout': '静止帧窗口 {frames} / 30f',
    'hud.injectParallax': '注入微视差呼吸动效',
    'hud.hb19Title': 'HB19 · 响度与闪避门禁',
    'hud.hb19Readout': '{lufs} LUFS · 闪避压限 {duck} dB',
    'hud.pass': '通过',
    'hud.warn': '警告',
    'hud.blocker': '阻断',
    'hud.clear': '通过',
    'hud.toastDamping': '已应用临界阻尼 (c = {c}) — HB17 通过',
    'hud.toastHb12': 'HB12 画面饱满度已恢复至 72.4% 优良',
    'hud.toastHb18': '已注入微视差呼吸动效 — HB18 12 / 30f 通过',

    // AI Director Copilot
    'ai.headerTag': 'AI 导演 · ANTIGRAVITY',
    'ai.msgRole': 'AI 导演',
    'ai.userRole': '创作者',
    'ai.applied': '已应用',
    'ai.applyPatch': '应用补丁',
    'ai.revertPatch': '撤销补丁',
    'ai.diffPreview': 'AST 补丁预览',
    'ai.welcome': '已载入当前 MotionIR 快照。MDZ AST 边界保护已激活，OPAQUE_USER_CODE 区块保持只读。点击下方快捷指令或直接输入导演命令。',
    'ai.chipOvershoot': '修复 HB17 弹簧过冲',
    'ai.chipTighten': '将 Act01 缩紧至 180f',
    'ai.chipJcut': '插入 -33ms J-Cut 音效',
    'ai.chipLivingHold': '修复 HB18 静态死帧',
    'ai.inputPlaceholder': '向 AI 导演下达时长、物理曲线或音画指令...',
    'ai.send': '发送',
    'ai.toastOvershoot': 'AI 导演：已应用临界阻尼 (c = {c})',
    'ai.toastTighten': 'AI 导演：Act01_HeroTitle 已缩紧至 180f',

    // Live Code Sync
    'code.liveAst': '实时 AST',
    'code.statusClean': '已同步',
    'code.statusDirty': '未保存',
    'code.statusSyncing': '同步中...',
    'code.statusLocked': '只读保护',
    'code.save': '保存 (Ctrl+S)',
    'code.managedBanner': '@vac:managed 区块支持与时间轴双向保真同步',
    'code.opaqueBanner': 'OPAQUE_USER_CODE 区块受 CST 逐字节保护',

    // ==================== Export Pre-Flight Modal ====================
    'modal.title': '导出前门禁预检',
    'modal.subtitle': '渲染前强制校验 HB17 / HB12 / HB18 / HB19 与 AST 完整性',
    'modal.checkHb17': 'HB17 · 弹簧过冲门禁 (≤ 8.0%)',
    'modal.checkHb12': 'HB12 · 画面饱满度门禁 (70%–80%)',
    'modal.checkHb18': 'HB18 · 静态死帧门禁 (≤ 30f)',
    'modal.checkHb19': 'HB19 · BS.1770-4 响度门禁 (-14.0 LUFS)',
    'modal.checking': '检测中...',
    'modal.badgePass': 'PASS',
    'modal.badgeWarn': 'WARN',
    'modal.badgeFail': 'FAIL',
    'modal.presetResolution': '分辨率',
    'modal.presetFps': '帧率',
    'modal.presetCodec': '编码预设',
    'modal.outputPath': '输出路径',
    'modal.startRender': '开始渲染导出',
    'modal.cancel': '取消',
    'modal.close': '关闭',
    'modal.autoRemediate': '自动修复并重检',
    'modal.exitExplain': 'VAC 防敷衍导出门禁已拦截本次渲染。请先修复阻断项后再混流输出主母版 MP4。',
    'modal.encoding': '正在编码 ProRes / H.264 BT.709...',
    'modal.muxing': '正在混流 Earshot -14.0 LUFS · 48kHz AAC-LC',
    'modal.progressFrames': '帧进度 {current} / {total}',
    'modal.progressEta': '预计剩余 {eta}',
    'modal.complete': '导出完成',
    'modal.openFolder': '打开输出目录',
    'modal.done': '完成',

    // Common
    'common.loading': '加载中...',
    'common.retry': '重试',
    'common.close': '关闭',
    'common.cancel': '取消',
    'common.confirm': '确认',
    'common.search': '搜索',
    'common.noResults': '无匹配结果',
    'common.frames': '{count} 帧',
    'common.fps': '{fps} FPS',
    'common.bpm': '{bpm} BPM'
  },

  en: {
    // ==================== ZONE 1: Top Unified Command Bar ====================
    'top.brand': 'VAC Studio',
    'top.projectSwitcher': 'Switch Project',
    'top.openProject': 'Open Project',
    'top.toggleLeft': 'Toggle Left Explorer',
    'top.toggleRight': 'Toggle Right Inspector',
    'top.daemonConnected': 'CONNECTED',
    'top.daemonConnecting': 'CONNECTING...',
    'top.daemonReconnecting': 'RECONNECTING...',
    'top.daemonDisconnected': 'DISCONNECTED',
    'top.daemonRetry': 'Retry',
    'top.engineRemotion': 'Remotion',
    'top.engineHyperframes': 'HyperFrames',
    'top.engineSvg': 'Vector / SVG',
    'top.engineVector': 'Vector Sandbox',
    'top.modeStage': 'Stage',
    'top.modeSplitDiff': 'Split Diff',
    'top.modeCode': 'Code',
    'top.splitDiff': 'Split Diff',
    'top.splitDiffTitle': 'Toggle Split Diff Curtain & Turbo Heatmap',
    'top.safeGuides': 'Safe Guides',
    'top.safeGuidesTitle': 'Toggle 16:9 Stage Safe-Area Guides',
    'top.clockPrefix': 'WebAudio',
    'top.clockMaster': 'WebAudio Master Clock',
    'top.langLabel': 'Language',
    'top.langZh': '中文',
    'top.langEn': 'EN',
    'top.gateReady': 'GATE READY',
    'top.gateBlocked': '{count} BLOCKERS',
    'top.gateWarning': '{count} WARNINGS',
    'top.exportVideo': 'Export Video',
    'top.exportBlocked': 'Export Blocked',
    'top.exportRendering': 'Rendering...',

    // Scenarios
    'scenario.nominal': 'Scenario: Nominal Clean',
    'scenario.hb17': 'Scenario: HB17 Overshoot',
    'scenario.hb12': 'Scenario: HB12 Sparse',
    'scenario.hb18': 'Scenario: HB18 Dead-Hold Block',
    'scenario.opaque': 'Scenario: OPAQUE_USER_CODE Lock',
    'scenario.diff': 'Scenario: Split Diff Heatmap',

    // ==================== ZONE 2: Left Activity Rail & Drawer ====================
    'left.railExplorer': 'Explorer & Scenes',
    'left.railArmory': 'Template Armory (287)',
    'left.railEarshot': 'Earshot BS.1770-4 Audio Bank',
    'left.titleExplorer': 'Explorer · Scenes',
    'left.badgeExplorer': '{count} ACTS',
    'left.titleArmory': 'Template Armory',
    'left.badgeArmory': '{count} ITEMS',
    'left.titleEarshot': 'Earshot Audio',
    'left.badgeEarshot': '-14.0 LUFS',
    'left.scenesGroup': 'SCENES',
    'left.mdzAst': 'MDZ AST',
    'left.assetsGroup': 'PROJECT ASSETS',
    'left.filesGroup': 'WORKSPACE FILES',
    'left.badgeOpaque': '🔒 OPAQUE_USER_CODE',
    'left.badgeManaged': '@vac:managed',
    'left.badgeMdz': 'MDZ',
    'left.specResolution': 'Resolution',
    'left.specTimebase': 'Timebase',
    'left.specEngine': 'Render Engine',
    'left.specGuard': 'AST Guard',
    'left.specGuardVal': 'MDZ Verified',
    'left.engineLabelRemotion': 'Remotion 4.x',
    'left.engineLabelHyperframes': 'HyperFrames HTML',
    'left.engineLabelSvg': 'Vector / SVG IR',
    'left.collapseTooltip': 'Collapse Left Drawer (Ctrl+B)',
    'left.expandTooltip': 'Expand Left Drawer (Ctrl+B)',

    // Template Armory
    'armory.searchPlaceholder': 'Search 287 OpenMotion templates...',
    'armory.catAll': 'All',
    'armory.catKeynote': 'Keynote',
    'armory.catBento': 'Bento',
    'armory.catMetal': '3D Metal',
    'armory.catTypography': 'Typography',
    'armory.dryRunValidate': 'Dry-Run Validate',
    'armory.assemble': 'Assemble into Project',
    'armory.clickPreview': '{fps} · Click to preview on stage',
    'armory.previewToast': 'Previewing Armory Template: {title}',
    'armory.canvasBadge': 'Armory Preview: {title}',
    'armory.empty': 'No matching templates found',
    'armory.totalCount': '{count} templates',

    // Earshot Sound Bank
    'earshot.searchPlaceholder': 'Search 252 Earshot SFX generators...',
    'earshot.integrated': 'BS.1770-4 INTEGRATED',
    'earshot.momentary': 'MOMENTARY',
    'earshot.hb19Clear': 'HB19 CLEAR',
    'earshot.hb19Blocked': 'HB19 ALERT',
    'earshot.jcutPreRoll': 'J-Cut Pre-Roll',
    'earshot.offsetMs': 'Psychoacoustic Offset (offset_ms)',
    'earshot.sidechainDucking': 'Stop-Down Notch Ducking',
    'earshot.audioBank': 'AUDIO BANK · WEB AUDIO SYNTH',
    'earshot.audition': 'Audition',
    'earshot.insertCue': 'Insert Cue',
    'earshot.cueJcutMeta': 'F298 (-33ms) · -9.0 dB Duck',
    'earshot.cueChimeMeta': 'F480 · Harmonic Fifth',
    'earshot.unavailable': 'Web Audio unavailable in this environment',
    'earshot.toastSubhit': 'Auditioning Bronze_SubHit_01 (-14.2 LUFS)',
    'earshot.toastJcut': 'Auditioning Keynote_Whoosh_JCut (-33ms lead · -9.0 dB duck)',
    'earshot.toastChime': 'Auditioning Astrolabe_Chime_60fps (Harmonic Fifth)',

    // ==================== ZONE 3A: Center 16:9 Stage & Transport ====================
    'stage.loadingEngine': 'Loading render engine...',
    'stage.engineReady': 'Engine Ready',
    'stage.diffRef': 'REFERENCE · GROUND TRUTH',
    'stage.diffRender': 'RENDER + TURBO HEATMAP',
    'stage.diffPass': 'D̄ = {delta} · PASS',
    'stage.diffFail': 'D̄ = {delta} · DRIFT',
    'stage.diffCurtainHint': 'Drag divider to compare pixel delta',
    'stage.diffOpacity': 'Blend Opacity',
    'stage.diffHeatmap': 'Turbo Heatmap',
    'stage.jumpStart': 'Jump to Start (Home)',
    'stage.jumpEnd': 'Jump to End (End)',
    'stage.stepBack': 'Step -1f (←)',
    'stage.stepForward': 'Step +1f (→)',
    'stage.playPause': 'Play / Pause (Space)',
    'stage.play': 'Play',
    'stage.pause': 'Pause',
    'stage.fullscreen': 'Fullscreen',
    'stage.exitFullscreen': 'Exit Fullscreen',
    'stage.aspectRatio': 'Aspect Ratio',
    'stage.aspect16_9': '16:9 Landscape (1920×1080)',
    'stage.aspect9_16': '9:16 Vertical (1080×1920)',
    'stage.aspect1_1': '1:1 Square (1080×1080)',
    'stage.aspect4_5': '4:5 Social (1080×1350)',
    'stage.loop': 'Loop',
    'stage.jumpNext': 'Jump to Next Scene',
    'stage.hb18Banner': 'HB18 DEAD-HOLD DETECTED ({frames}f > 30f)',
    'stage.backgroundFreeze': 'Clock auto-frozen while tab is inactive',

    // ==================== ZONE 3B: Rigid 5-Track Timeline Dock ====================
    'timeline.masterSeq': 'Master Sequence',
    'timeline.dragHint': 'Drag right edge of MDZ clips to live-sync TSX',
    'timeline.timecode': 'SMPTE TIMECODE',
    'timeline.zoom': 'Zoom',
    'timeline.zoomIn': 'Zoom In Timeline',
    'timeline.zoomOut': 'Zoom Out Timeline',
    'timeline.bpmSnap': 'BPM Snap',
    'timeline.laneScenes': 'Scenes (MDZ)',
    'timeline.laneScenesSub': '{count} Acts · AST Bound',
    'timeline.laneFragments': 'Fragments',
    'timeline.laneFragmentsSub': 'Word Count & Beat Anchors',
    'timeline.laneCarrier': 'Carrier / Transitions',
    'timeline.laneCarrierSub': 'waterfall · rack_focus · zoom',
    'timeline.laneAudio': 'Earshot Audio',
    'timeline.laneAudioSub': 'Psychoacoustic Lead · Notch',
    'timeline.laneGates': 'Anti-Slop Gates',
    'timeline.laneGatesSub': 'HB1–HB19 Live Telemetry',
    'timeline.handleLocked': 'Locked: OPAQUE_USER_CODE',
    'timeline.handleResize': 'Drag to resize durationInFrames',
    'timeline.opaqueToast': '🔒 OPAQUE_USER_CODE — Timeline AST mutation blocked on protected node',
    'timeline.gateHb17Fail': 'HB17 OVERSHOOT',
    'timeline.gateHb17Pass': 'HB17 PASS',
    'timeline.gateHb12Warn': 'HB12 SPARSE',
    'timeline.gateHb12Pass': 'HB12 NOMINAL',
    'timeline.gateHb18Fail': 'HB18 DEAD-HOLD',
    'timeline.gateHb18Pass': 'HB18 LIVING',

    // ==================== ZONE 4: Right Panel (Inspector / HUD / AI / Code) ====================
    'right.tabInspector': 'Inspector',
    'right.tabHud': 'Anti-Slop HUD',
    'right.tabAi': 'AI Director',
    'right.tabCode': 'Code Sync',
    'right.collapseTooltip': 'Collapse Right Panel (Ctrl+Alt+B)',
    'right.expandTooltip': 'Expand Right Panel (Ctrl+Alt+B)',

    // Inspector
    'inspector.title': 'Node Inspector',
    'inspector.empty': 'Select a Scene, Fragment, or Audio Cue from the Timeline or Explorer',
    'inspector.sectionTiming': 'Timing & Beats',
    'inspector.sectionTransition': 'Transition & Carrier',
    'inspector.sectionAudio': 'Audio & Psychoacoustics',
    'inspector.sectionTokens': 'Design Tokens',
    'inspector.durationFrames': 'Duration (durationInFrames)',
    'inspector.startFrame': 'Start Frame (from)',
    'inspector.transitionType': 'Transition Type',
    'inspector.offsetMs': 'Lead Offset (offset_ms)',
    'inspector.bedDb': 'Bed Level (bedDb)',
    'inspector.opaqueNotice': 'Protected as OPAQUE_USER_CODE. Edit manually in Live Code Sync.',
    'inspector.managedNotice': 'Managed via @vac:managed. Changes sync atomically via CST-preserving AST.',

    // Anti-Slop HUD
    'hud.verdictBlocked': 'EXPORT BLOCKED · {count} GATE',
    'hud.verdictBlockedScore': '{pass}/4 PASS',
    'hud.verdictWarn': 'HB12 SPARSE WARNING',
    'hud.verdictWarnScore': '3/4 + WARN',
    'hud.verdictNominal': 'ALL GATES NOMINAL',
    'hud.verdictNominalScore': '4/4 PASS',
    'hud.hb17Title': 'HB17 · Spring Physics',
    'hud.hb17ReadoutPass': 'Overshoot: {pct}% · Critically Damped',
    'hud.hb17ReadoutFail': 'Overshoot: {pct}% · Exceeds 8.0% Cap',
    'hud.svgLimit': '1.08x LIMIT',
    'hud.damping': 'Damping (c)',
    'hud.stiffness': 'Stiffness (k)',
    'hud.applyCriticalDamping': 'Apply Critical Damping',
    'hud.hb12Title': 'HB12 · Visual Fullness',
    'hud.hb12Readout': '{pct}% Active Pixel Occupancy',
    'hud.hb12Optimal': 'OPTIMAL',
    'hud.hb12Sparse': 'SPARSE WARN',
    'hud.restoreDensity': 'Restore Keynote Density',
    'hud.hb18Title': 'HB18 · Living Hold',
    'hud.hb18Readout': '{frames} / 30f Static Window',
    'hud.injectParallax': 'Inject Micro-Parallax Drift',
    'hud.hb19Title': 'HB19 · Earshot Pumping',
    'hud.hb19Readout': '{lufs} LUFS · Ducking {duck} dB',
    'hud.pass': 'PASS',
    'hud.warn': 'WARN',
    'hud.blocker': 'BLOCKER',
    'hud.clear': 'CLEAR',
    'hud.toastDamping': 'Critical damping applied (c = {c}) — HB17 PASS',
    'hud.toastHb12': 'HB12 Visual Fullness restored to 72.4% Optimal',
    'hud.toastHb18': 'HB18 Micro-Parallax injected — 12 / 30f PASS',

    // AI Director Copilot
    'ai.headerTag': 'AI DIRECTOR · ANTIGRAVITY',
    'ai.msgRole': 'AI DIRECTOR',
    'ai.userRole': 'DIRECTOR',
    'ai.applied': 'APPLIED',
    'ai.applyPatch': 'Apply Patch',
    'ai.revertPatch': 'Revert',
    'ai.diffPreview': 'AST Patch Preview',
    'ai.welcome': 'Loaded active MotionIR snapshot. MDZ AST guards are active and OPAQUE_USER_CODE remains read-only. Pick a quick action or enter a directive below.',
    'ai.chipOvershoot': 'Fix HB17 spring overshoot',
    'ai.chipTighten': 'Tighten Act01 to 180f',
    'ai.chipJcut': 'Add -33ms J-Cut cue',
    'ai.chipLivingHold': 'Fix HB18 dead-hold',
    'ai.inputPlaceholder': 'Ask AI Director to adjust timing, physics, or audio...',
    'ai.send': 'Send',
    'ai.toastOvershoot': 'AI Director: Applied critical damping (c = {c})',
    'ai.toastTighten': 'AI Director: Act01_HeroTitle tightened to 180f',

    // Live Code Sync
    'code.liveAst': 'LIVE AST',
    'code.statusClean': 'SYNCED',
    'code.statusDirty': 'UNSAVED',
    'code.statusSyncing': 'SYNCING...',
    'code.statusLocked': 'LOCKED',
    'code.save': 'Save (Ctrl+S)',
    'code.managedBanner': '@vac:managed regions sync bidirectionally with the Timeline',
    'code.opaqueBanner': 'OPAQUE_USER_CODE blocks are preserved byte-for-byte via CST',

    // ==================== Export Pre-Flight Modal ====================
    'modal.title': 'Export Pre-Flight Gate Check',
    'modal.subtitle': 'Mandatory HB17 / HB12 / HB18 / HB19 & AST integrity verification before render',
    'modal.checkHb17': 'HB17 · Spring Overshoot (≤ 8.0%)',
    'modal.checkHb12': 'HB12 · Visual Fullness (70%–80%)',
    'modal.checkHb18': 'HB18 · Living Hold (≤ 30f)',
    'modal.checkHb19': 'HB19 · BS.1770-4 Loudness (-14.0 LUFS)',
    'modal.checking': 'CHECKING...',
    'modal.badgePass': 'PASS',
    'modal.badgeWarn': 'WARN',
    'modal.badgeFail': 'FAIL',
    'modal.presetResolution': 'Resolution',
    'modal.presetFps': 'Frame Rate',
    'modal.presetCodec': 'Codec Preset',
    'modal.outputPath': 'Output Path',
    'modal.startRender': 'Start Render',
    'modal.cancel': 'Cancel',
    'modal.close': 'Close',
    'modal.autoRemediate': 'Auto-Remediate & Re-Run',
    'modal.exitExplain': 'Export halted by VAC Anti-Slop Pre-Flight Gate. Remediate blocker(s) before muxing master MP4.',
    'modal.encoding': 'Encoding ProRes / H.264 BT.709...',
    'modal.muxing': 'Muxing Earshot -14.0 LUFS · 48kHz AAC-LC',
    'modal.progressFrames': 'Frame {current} / {total}',
    'modal.progressEta': 'ETA {eta}',
    'modal.complete': 'Export Complete',
    'modal.openFolder': 'Open Output Folder',
    'modal.done': 'Done',

    // Common
    'common.loading': 'Loading...',
    'common.retry': 'Retry',
    'common.close': 'Close',
    'common.cancel': 'Cancel',
    'common.confirm': 'Confirm',
    'common.search': 'Search',
    'common.noResults': 'No results',
    'common.frames': '{count}f',
    'common.fps': '{fps} FPS',
    'common.bpm': '{bpm} BPM'
  }
};

export function getInitialStudioLocale(): StudioLocale {
  if (typeof window === 'undefined') {
    return DEFAULT_STUDIO_LOCALE;
  }
  try {
    const saved = window.localStorage.getItem(STUDIO_LANG_STORAGE_KEY);
    if (saved === 'zh' || saved === 'en') {
      return saved;
    }
  } catch {
    // Ignore storage access errors in restricted contexts
  }
  return DEFAULT_STUDIO_LOCALE;
}

export function translateStudioKey(
  locale: StudioLocale,
  key: string,
  vars?: StudioTranslationVars
): string {
  const dict = STUDIO_TRANSLATIONS[locale] ?? STUDIO_TRANSLATIONS[DEFAULT_STUDIO_LOCALE];
  let template = dict[key] ?? STUDIO_TRANSLATIONS.en[key] ?? key;

  if (vars) {
    for (const [varKey, value] of Object.entries(vars)) {
      template = template.replace(new RegExp(`\\{${varKey}\\}`, 'g'), String(value));
    }
  }

  return template;
}

export interface StudioI18nContextValue {
  locale: StudioLocale;
  setLocale: (next: StudioLocale) => void;
  toggleLocale: () => void;
  t: (key: string, vars?: StudioTranslationVars) => string;
}

const defaultContextValue: StudioI18nContextValue = {
  locale: DEFAULT_STUDIO_LOCALE,
  setLocale: () => {},
  toggleLocale: () => {},
  t: (key, vars) => translateStudioKey(DEFAULT_STUDIO_LOCALE, key, vars)
};

const StudioI18nContext = createContext<StudioI18nContextValue>(defaultContextValue);

export interface StudioI18nProviderProps {
  children: React.ReactNode;
  initialLocale?: StudioLocale;
}

export function StudioI18nProvider({ children, initialLocale }: StudioI18nProviderProps) {
  const [locale, setLocaleState] = useState<StudioLocale>(() => initialLocale ?? getInitialStudioLocale());

  const setLocale = useCallback((next: StudioLocale) => {
    const normalized: StudioLocale = next === 'en' ? 'en' : 'zh';
    setLocaleState(normalized);
    if (typeof window !== 'undefined') {
      try {
        window.localStorage.setItem(STUDIO_LANG_STORAGE_KEY, normalized);
      } catch {
        // Ignore storage quota / privacy mode errors
      }
    }
  }, []);

  const toggleLocale = useCallback(() => {
    setLocaleState((prev) => {
      const next: StudioLocale = prev === 'zh' ? 'en' : 'zh';
      if (typeof window !== 'undefined') {
        try {
          window.localStorage.setItem(STUDIO_LANG_STORAGE_KEY, next);
        } catch {
          // Ignore storage quota / privacy mode errors
        }
      }
      return next;
    });
  }, []);

  useEffect(() => {
    if (typeof document !== 'undefined') {
      document.documentElement.lang = locale === 'zh' ? 'zh-CN' : 'en';
    }
  }, [locale]);

  const t = useCallback(
    (key: string, vars?: StudioTranslationVars) => translateStudioKey(locale, key, vars),
    [locale]
  );

  const value = useMemo<StudioI18nContextValue>(
    () => ({
      locale,
      setLocale,
      toggleLocale,
      t
    }),
    [locale, setLocale, toggleLocale, t]
  );

  return <StudioI18nContext.Provider value={value}>{children}</StudioI18nContext.Provider>;
}

export function useStudioI18n(): StudioI18nContextValue {
  return useContext(StudioI18nContext);
}
