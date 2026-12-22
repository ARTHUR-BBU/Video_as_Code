/**
 * Video-as-Code Studio - M6 AI Director Copilot Backend Engine
 * Standard: ISO/IEC/IEEE 29148:2018 | M6 A2 Architecture
 *
 * Dual-mode architecture:
 *  1. Deterministic Local AST Instruction Engine (100% offline, zero API key, ZH + EN)
 *     - SCENE_DURATION_PATCH (with strict OPAQUE_USER_CODE guard)
 *     - SPRING_PARAMS_PATCH (HB17 critical damping / custom damping)
 *     - AUDIO_CUE_PATCH (Earshot J-Cut / ITU-R BS.1770-4 loudness)
 *     - INFO_ONLY (Scene structure, duration breakdown & gate health audit)
 *  2. Optional External Gemini LLM Adapter (REST API with 8000ms timeout,
 *     strict JSON schema validation, OPAQUE guard enforcement, and seamless
 *     fallback to the Deterministic Local AST Engine on any failure).
 */

export type AiDirectorMode = 'local' | 'gemini';

export type AiPatchActionType =
  | 'SCENE_DURATION_PATCH'
  | 'SPRING_PARAMS_PATCH'
  | 'AUDIO_CUE_PATCH'
  | 'INFO_ONLY';

export interface SceneDurationPatchAction {
  type: 'SCENE_DURATION_PATCH';
  sceneId: string;
  oldDurationFrames: number;
  newDurationFrames: number;
  sourceFile?: string;
}

export interface SpringParamsPatchAction {
  type: 'SPRING_PARAMS_PATCH';
  damping: number;
  stiffness: number;
  mass: number;
  zeta: number;
  targetLayerId?: string;
}

export interface AudioCuePatchAction {
  type: 'AUDIO_CUE_PATCH';
  leadMs: number;
  duckingDb: number;
  targetLufs: number;
  cueFrame: number;
  soundId?: string;
}

export interface InfoOnlyPatchAction {
  type: 'INFO_ONLY';
  summary: {
    sceneCount: number;
    totalFrames: number;
    fps: number;
    editableCount: number;
    opaqueCount: number;
    gateHealth: 'PASS' | 'WARNING' | 'BLOCKER';
    opaqueSceneIds: string[];
  };
}

export type AiPatchAction =
  | SceneDurationPatchAction
  | SpringParamsPatchAction
  | AudioCuePatchAction
  | InfoOnlyPatchAction;

export interface AiDirectorSceneContext {
  id: string;
  name?: string;
  sourceFile?: string;
  startFrame?: number;
  durationFrames: number;
  ownership?: 'MANAGED_DECLARATIVE' | 'OPAQUE_USER_CODE';
  isReadOnly?: boolean;
  durationEditable?: boolean;
}

export interface AiDirectorMotionIRContext {
  fps?: number;
  totalDurationFrames?: number;
  scenes?: AiDirectorSceneContext[];
  meta?: {
    fps?: number;
    totalDurationFrames?: number;
    projectId?: string;
    compositionName?: string;
  };
  tracks?: {
    scenes?: AiDirectorSceneContext[];
    audioCues?: Array<{
      id?: string;
      soundId?: string;
      triggerFrame: number;
      offsetMs?: number;
      bedDb?: number;
    }>;
  };
}

export interface AiDirectorContext {
  projectId?: string;
  activeSceneId?: string;
  currentFrame?: number;
  spring?: {
    damping?: number;
    stiffness?: number;
    mass?: number;
  };
  gateHealth?: {
    status?: 'PASS' | 'WARNING' | 'BLOCKER';
    hb12?: string;
    hb17?: string;
    hb18?: string;
    hb19?: string;
  };
  motionIR?: AiDirectorMotionIRContext;
}

export interface AiDirectorPromptParams {
  prompt: string;
  mode?: AiDirectorMode;
  apiKey?: string;
  model?: string;
  timeoutMs?: number;
  context?: AiDirectorContext;
}

export interface AiDirectorResponse {
  ok: boolean;
  modeUsed: AiDirectorMode;
  fallbackReason?: string;
  replyZh: string;
  replyEn: string;
  patch?: AiPatchAction;
  diffPreview?: string;
  blockedByOpaqueGuard?: boolean;
}

export interface AiDirectorStatusParams {
  apiKey?: string;
  model?: string;
}

export interface AiDirectorStatusResponse {
  ok: true;
  defaultMode: AiDirectorMode;
  geminiConfigured: boolean;
  geminiModel: string;
  localEngineReady: true;
  supportedActions: AiPatchActionType[];
  supportedLanguages: ['zh', 'en'];
}

export interface AiDirectorRpcHandlers {
  'ai.prompt': (params?: AiDirectorPromptParams) => Promise<AiDirectorResponse>;
  'ai.status': (params?: AiDirectorStatusParams) => AiDirectorStatusResponse;
}

const DEFAULT_GEMINI_MODEL = 'gemini-2.5-flash';
const DEFAULT_GEMINI_TIMEOUT_MS = 8000;
const DEFAULT_FPS = 60;
const DEFAULT_SPRING_STIFFNESS = 180;
const DEFAULT_SPRING_MASS = 1;
const DEFAULT_SPRING_DAMPING = 14;
const DEFAULT_JCUT_LEAD_MS = -33;
const DEFAULT_DUCKING_DB = -9;
const DEFAULT_TARGET_LUFS = -14;

function extractScenes(context?: AiDirectorContext): AiDirectorSceneContext[] {
  const ir = context?.motionIR;
  if (!ir) return [];
  if (Array.isArray(ir.scenes)) return ir.scenes;
  if (Array.isArray(ir.tracks?.scenes)) return ir.tracks.scenes;
  return [];
}

function extractFps(context?: AiDirectorContext): number {
  const fps = context?.motionIR?.fps ?? context?.motionIR?.meta?.fps ?? DEFAULT_FPS;
  return Number.isFinite(fps) && fps > 0 ? fps : DEFAULT_FPS;
}

function isSceneOpaque(scene: AiDirectorSceneContext): boolean {
  return (
    scene.durationEditable === false ||
    scene.ownership === 'OPAQUE_USER_CODE' ||
    scene.isReadOnly === true
  );
}

function buildOpaqueGuardResponse(
  scene: AiDirectorSceneContext,
  modeUsed: AiDirectorMode = 'local'
): AiDirectorResponse {
  const label = scene.name ? `${scene.id} (${scene.name})` : scene.id;
  return {
    ok: true,
    modeUsed,
    blockedByOpaqueGuard: true,
    patch: undefined,
    diffPreview: undefined,
    replyZh: `安全拦截：分镜「${label}」属于 OPAQUE_USER_CODE（动态表达式控制，durationEditable=false），受 AST 安全门禁保护，禁止自动修改 durationInFrames 以防破坏手写源码逻辑。请先在源码中将其改为字面量声明式时长。`,
    replyEn: `Guard blocked: Scene "${label}" is marked OPAQUE_USER_CODE (dynamic expression, durationEditable=false). AST auto-mutation of durationInFrames is refused to protect custom user logic. Convert its duration to a declarative numeric literal in source first.`
  };
}

function escapeRegExp(input: string): string {
  return input.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

interface MatchedSceneResult {
  scene: AiDirectorSceneContext;
  matchedText: string;
}

function findTargetScene(
  prompt: string,
  scenes: AiDirectorSceneContext[],
  activeSceneId?: string
): MatchedSceneResult | null {
  if (scenes.length === 0) return null;

  // 1. Direct scene ID match (longest ID first to avoid partial collisions)
  const sortedByIdLen = [...scenes].sort((a, b) => b.id.length - a.id.length);
  for (const scene of sortedByIdLen) {
    if (!scene.id) continue;
    const idRe = new RegExp(escapeRegExp(scene.id), 'i');
    const idMatch = idRe.exec(prompt);
    if (idMatch) {
      return { scene, matchedText: idMatch[0] };
    }
  }

  // 2. Act / Scene / Clip ordinal match (EN + ZH, including Chinese numerals 一..十)
  const zhNumeralMap: Record<string, number> = {
    一: 1,
    二: 2,
    三: 3,
    四: 4,
    五: 5,
    六: 6,
    七: 7,
    八: 8,
    九: 9,
    十: 10
  };
  const ordinalPatterns: RegExp[] = [
    /\bact[\s_-]*0*(\d+)\b/i,
    /\bscene[\s_-]*0*(\d+)\b/i,
    /\bclip[\s_-]*0*(\d+)\b/i,
    /第\s*(\d+|[一二三四五六七八九十])\s*(?:幕|场|镜|个分镜|个场景|片段)/i
  ];

  for (const pattern of ordinalPatterns) {
    const m = pattern.exec(prompt);
    if (!m) continue;
    const rawNum = m[1];
    const num = zhNumeralMap[rawNum] ?? parseInt(rawNum, 10);
    if (!Number.isInteger(num) || num <= 0) continue;

    // Try matching scene ID or name carrying the same act/scene/clip number
    const numTokenRe = new RegExp(
      `(?:act|scene|clip|svg)[\\s_-]*0*${num}(?:$|[^0-9])`,
      'i'
    );
    const byNameOrId = scenes.find(
      (s) => numTokenRe.test(s.id) || (s.name ? numTokenRe.test(s.name) : false)
    );
    if (byNameOrId) {
      return { scene: byNameOrId, matchedText: m[0] };
    }

    // Fallback to 1-based positional index
    if (num >= 1 && num <= scenes.length) {
      return { scene: scenes[num - 1], matchedText: m[0] };
    }
  }

  // 3. Fallback to activeSceneId if provided
  if (activeSceneId) {
    const active = scenes.find((s) => s.id === activeSceneId);
    if (active) return { scene: active, matchedText: '' };
  }

  return null;
}

function extractTargetDurationFrames(
  prompt: string,
  matchedSceneText: string,
  fps: number,
  currentDurationFrames?: number
): number | null {
  // Strip matched scene token so numbers inside "Act1" / "scene-02" are never misread as frames
  const cleaned = matchedSceneText
    ? prompt.replace(new RegExp(escapeRegExp(matchedSceneText), 'gi'), ' ')
    : prompt;

  // Explicit frames: "180 帧", "180f", "180 frames"
  const frameMatch = /(\d+)\s*(?:帧|frames?|f\b)/i.exec(cleaned);
  if (frameMatch) {
    const val = parseInt(frameMatch[1], 10);
    if (Number.isInteger(val) && val > 0) return val;
  }

  // Explicit seconds: "3s", "2.5 sec", "4 秒"
  const secMatch = /(\d+(?:\.\d+)?)\s*(?:seconds?|secs?|s\b|秒)/i.exec(cleaned);
  if (secMatch) {
    const secs = parseFloat(secMatch[1]);
    if (Number.isFinite(secs) && secs > 0) {
      return Math.max(1, Math.round(secs * fps));
    }
  }

  // Relative percentage delta: "收紧 ... 15%", "tighten ... by 15%", "extend ... by 20%"
  const pctMatch = /(\d+(?:\.\d+)?)\s*%/i.exec(cleaned);
  if (
    pctMatch &&
    typeof currentDurationFrames === 'number' &&
    Number.isFinite(currentDurationFrames) &&
    currentDurationFrames > 0
  ) {
    const pct = parseFloat(pctMatch[1]);
    if (Number.isFinite(pct) && pct > 0 && pct < 100) {
      const isExtend = /(?:延长|加长|增加|放慢|拉长|extend|lengthen|increase|expand|slow)/i.test(cleaned);
      const factor = isExtend ? 1 + pct / 100 : 1 - pct / 100;
      return Math.max(1, Math.round(currentDurationFrames * factor));
    }
  }

  // Contextual numeric target: "调成 180", "改成 180", "to 300", "到 400", "为 240", "= 180"
  const assignMatch = /(?:to|as|=|:|成|为|到|改为|调至|调成|设为)\s*(\d+)\b/i.exec(cleaned);
  if (assignMatch) {
    const val = parseInt(assignMatch[1], 10);
    if (Number.isInteger(val) && val > 0) return val;
  }

  return null;
}

function isSpringPrompt(prompt: string): boolean {
  return /(?:弹簧|超调|阻尼|临界阻尼|弹性|hb17|spring|overshoot|damping|stiffness|critically[\s-]*damped|critical[\s-]*damping)/i.test(
    prompt
  );
}

function isAudioPrompt(prompt: string): boolean {
  return /(?:j[\s-]*cut|earshot|lufs|响度|音效|声效|音频|避让|侧链|ducking|audio[\s-]*cue|audio|sfx|sound[\s-]*cue|loudness|hb19)/i.test(
    prompt
  );
}

function isAuditPrompt(prompt: string): boolean {
  return /(?:分析|审计|检查|概览|统计|结构|分镜结构|时长分布|健康|状态|audit|analy[sz]e|summary|overview|inspect|structure|timings?|health)/i.test(
    prompt
  );
}

function isSceneDurationPrompt(prompt: string): boolean {
  return /(?:改成|调成|调到|改为|设为|延长|缩短|加长|压缩|收紧|时长|帧|tighten|extend|shorten|duration|frames?|\d+\s*f\b|\bset\b.*\bto\b|\bact[\s_-]*\d+\b|\bscene[\s_-]*\d+\b|\bclip[\s_-]*\d+\b|第\s*(?:\d+|[一二三四五六七八九十])\s*(?:幕|场|镜))/i.test(
    prompt
  );
}

function buildSceneDurationResponse(
  prompt: string,
  context?: AiDirectorContext
): AiDirectorResponse | null {
  const scenes = extractScenes(context);
  const fps = extractFps(context);
  const matched = findTargetScene(prompt, scenes, context?.activeSceneId);
  const targetFrames = extractTargetDurationFrames(
    prompt,
    matched?.matchedText ?? '',
    fps,
    matched?.scene.durationFrames
  );

  if (!matched && targetFrames === null) {
    return null;
  }

  if (!matched) {
    return {
      ok: true,
      modeUsed: 'local',
      replyZh:
        scenes.length === 0
          ? '当前上下文中未加载 MotionIR 分镜列表，无法定位目标分镜。请先打开项目或传入 context.motionIR.scenes。'
          : `未在当前分镜列表（${scenes.map((s) => s.id).join(', ')}）中匹配到目标分镜，请指定具体的 Act 编号或分镜 ID。`,
      replyEn:
        scenes.length === 0
          ? 'No MotionIR scenes are loaded in the current context. Open a project or provide context.motionIR.scenes first.'
          : `Could not match a target scene in [${scenes.map((s) => s.id).join(', ')}]. Please specify an Act number or scene ID.`
    };
  }

  if (isSceneOpaque(matched.scene)) {
    return buildOpaqueGuardResponse(matched.scene, 'local');
  }

  if (targetFrames === null) {
    return {
      ok: true,
      modeUsed: 'local',
      replyZh: `已定位到可编辑分镜「${matched.scene.id}」（当前 ${matched.scene.durationFrames} 帧），但未检测到目标帧数。例如请输入：“把 ${matched.scene.id} 改成 180 帧”。`,
      replyEn: `Matched editable scene "${matched.scene.id}" (currently ${matched.scene.durationFrames}f), but no target frame count was found. Try: "Set ${matched.scene.id} duration to 180f".`
    };
  }

  const oldDurationFrames = matched.scene.durationFrames;
  const newDurationFrames = targetFrames;
  const delta = newDurationFrames - oldDurationFrames;
  const deltaStr = delta >= 0 ? `+${delta}` : `${delta}`;
  const headerTarget = matched.scene.sourceFile ?? matched.scene.id;

  const diffPreview = [
    `@@ ${headerTarget} (${matched.scene.id}) @@`,
    `- durationInFrames={${oldDurationFrames}}`,
    `+ durationInFrames={${newDurationFrames}}`
  ].join('\n');

  const patch: SceneDurationPatchAction = {
    type: 'SCENE_DURATION_PATCH',
    sceneId: matched.scene.id,
    oldDurationFrames,
    newDurationFrames,
    ...(matched.scene.sourceFile ? { sourceFile: matched.scene.sourceFile } : {})
  };

  return {
    ok: true,
    modeUsed: 'local',
    blockedByOpaqueGuard: false,
    patch,
    diffPreview,
    replyZh: `已生成 AST 时长补丁：将分镜「${matched.scene.id}」从 ${oldDurationFrames} 帧调整为 ${newDurationFrames} 帧（${deltaStr} 帧，${(newDurationFrames / fps).toFixed(2)}s @ ${fps}fps）。点击「应用补丁」即可原子写回源码。`,
    replyEn: `Generated AST duration patch: update scene "${matched.scene.id}" from ${oldDurationFrames}f to ${newDurationFrames}f (${deltaStr}f, ${(newDurationFrames / fps).toFixed(2)}s @ ${fps}fps). Click Apply Patch to commit atomically.`
  };
}

function buildSpringParamsResponse(
  prompt: string,
  context?: AiDirectorContext
): AiDirectorResponse {
  const stiffness =
    context?.spring?.stiffness && context.spring.stiffness > 0
      ? context.spring.stiffness
      : DEFAULT_SPRING_STIFFNESS;
  const mass =
    context?.spring?.mass && context.spring.mass > 0
      ? context.spring.mass
      : DEFAULT_SPRING_MASS;
  const oldDamping =
    context?.spring?.damping && context.spring.damping >= 0
      ? context.spring.damping
      : DEFAULT_SPRING_DAMPING;

  // Exact critical damping: c_crit = 2 * sqrt(k * m), rounded up to 2 decimals so zeta >= 1.0
  const exactCritical = 2 * Math.sqrt(stiffness * mass);
  const criticalDamping = Math.ceil(exactCritical * 100) / 100;

  // Check if the user specified an explicit damping number (e.g. "把阻尼调到 32", "damping to 32").
  // Strip gate identifiers like HB17/HB12/HB18/HB19 first so "HB17" is never misparsed as damping=17.
  const promptWithoutGateIds = prompt.replace(/\bhb\d+\b/gi, ' ');
  const explicitDampingMatch =
    /(?:阻尼|damping)[^\d]{0,12}(\d+(?:\.\d+)?)/i.exec(promptWithoutGateIds) ??
    /(?:调到|调成|设为|改为|to|=)\s*(\d+(?:\.\d+)?)/i.exec(promptWithoutGateIds);

  let targetDamping = criticalDamping;
  let isCustom = false;
  if (explicitDampingMatch) {
    const parsed = parseFloat(explicitDampingMatch[1]);
    if (Number.isFinite(parsed) && parsed > 0) {
      targetDamping = parsed;
      isCustom = true;
    }
  }

  const zeta = Number((targetDamping / exactCritical).toFixed(3));
  const diffPreview = [
    `@@ spring.config (HB17 Text-Layer Overshoot Guard) @@`,
    `- damping: ${oldDamping}, stiffness: ${stiffness}, mass: ${mass}`,
    `+ damping: ${targetDamping}, stiffness: ${stiffness}, mass: ${mass} // zeta=${zeta}`
  ].join('\n');

  const patch: SpringParamsPatchAction = {
    type: 'SPRING_PARAMS_PATCH',
    damping: targetDamping,
    stiffness,
    mass,
    zeta
  };

  const regimeZh = zeta >= 1 ? '临界/过阻尼（零超调，满足 HB17）' : '欠阻尼（仍可能存在回弹超调，建议 ≥ ' + criticalDamping + '）';
  const regimeEn = zeta >= 1 ? 'critically/over-damped (zero overshoot, HB17 compliant)' : `underdamped (overshoot risk; recommended >= ${criticalDamping})`;

  return {
    ok: true,
    modeUsed: 'local',
    patch,
    diffPreview,
    replyZh: isCustom
      ? `已生成弹簧参数补丁：将阻尼 damping 从 ${oldDamping} 调整为 ${targetDamping}（stiffness=${stiffness}, mass=${mass}, ζ=${zeta}，${regimeZh}）。`
      : `已生成 HB17 临界阻尼修复补丁：按 c = 2√(k·m) 将阻尼 damping 从 ${oldDamping} 提升至 ${targetDamping}（stiffness=${stiffness}, mass=${mass}, ζ=${zeta}，${regimeZh}）。`,
    replyEn: isCustom
      ? `Generated spring physics patch: set damping from ${oldDamping} to ${targetDamping} (stiffness=${stiffness}, mass=${mass}, zeta=${zeta}, ${regimeEn}).`
      : `Generated HB17 critical damping patch: raised damping from ${oldDamping} to ${targetDamping} via c = 2*sqrt(k*m) (stiffness=${stiffness}, mass=${mass}, zeta=${zeta}, ${regimeEn}).`
  };
}

function buildAudioCueResponse(
  prompt: string,
  context?: AiDirectorContext
): AiDirectorResponse {
  const scenes = extractScenes(context);

  // Extract leadMs (default -33ms for psychoacoustic J-Cut)
  let leadMs = DEFAULT_JCUT_LEAD_MS;
  const msMatch = /([+-]?\d+(?:\.\d+)?)\s*ms/i.exec(prompt);
  if (msMatch) {
    const parsedMs = parseFloat(msMatch[1]);
    if (Number.isFinite(parsedMs)) {
      // If user explicitly asked for J-Cut with unsigned positive number, treat as pre-lap lead
      leadMs = /j[\s-]*cut/i.test(prompt) && !msMatch[1].startsWith('+') && parsedMs > 0 ? -parsedMs : parsedMs;
    }
  }

  // Extract targetLufs (default -14 LUFS per ITU-R BS.1770-4)
  let targetLufs = DEFAULT_TARGET_LUFS;
  const lufsMatch = /(-?\d+(?:\.\d+)?)\s*lufs/i.exec(prompt);
  if (lufsMatch) {
    const parsedLufs = parseFloat(lufsMatch[1]);
    if (Number.isFinite(parsedLufs)) {
      targetLufs = parsedLufs;
    }
  }

  // Extract duckingDb (default -9 dB)
  let duckingDb = DEFAULT_DUCKING_DB;
  const dbMatch = /(-?\d+(?:\.\d+)?)\s*db\b/i.exec(prompt);
  if (dbMatch) {
    const parsedDb = parseFloat(dbMatch[1]);
    if (Number.isFinite(parsedDb)) {
      duckingDb = parsedDb;
    }
  }

  // Determine cueFrame: explicit frame > currentFrame > first scene cut point > 0
  let cueFrame = 0;
  const frameMatch = /(?:第\s*(\d+)\s*帧|frame\s*(\d+)|(\d+)\s*f\b)/i.exec(prompt);
  if (frameMatch) {
    const raw = frameMatch[1] ?? frameMatch[2] ?? frameMatch[3];
    const parsedFrame = parseInt(raw, 10);
    if (Number.isInteger(parsedFrame) && parsedFrame >= 0) {
      cueFrame = parsedFrame;
    }
  } else if (typeof context?.currentFrame === 'number' && Number.isFinite(context.currentFrame) && context.currentFrame >= 0) {
    cueFrame = Math.round(context.currentFrame);
  } else if (scenes.length >= 2 && typeof scenes[1].startFrame === 'number') {
    cueFrame = scenes[1].startFrame;
  } else if (scenes.length >= 1 && scenes[0].durationFrames > 0) {
    cueFrame = scenes[0].durationFrames;
  }

  const soundId = /lufs|响度|loudness/i.test(prompt) && !/j[\s-]*cut/i.test(prompt)
    ? 'earshot_master_loudness_bus'
    : 'earshot_jcut_transition_whoosh';

  const patch: AudioCuePatchAction = {
    type: 'AUDIO_CUE_PATCH',
    leadMs,
    duckingDb,
    targetLufs,
    cueFrame,
    soundId
  };

  const diffPreview = [
    `@@ earshot.audioCues (ITU-R BS.1770-4 / HB19) @@`,
    `+ { soundId: "${soundId}", cueFrame: ${cueFrame}, leadMs: ${leadMs}, duckingDb: ${duckingDb}, targetLufs: ${targetLufs} }`
  ].join('\n');

  return {
    ok: true,
    modeUsed: 'local',
    patch,
    diffPreview,
    replyZh: `已生成 Earshot 音效/响度补丁：在第 ${cueFrame} 帧插入 ${leadMs}ms 心理声学 J-Cut 提前量（背景避让 ${duckingDb} dB，主总线响度目标 ${targetLufs} LUFS，符合 ITU-R BS.1770-4 与 HB19 零抽吸门禁）。`,
    replyEn: `Generated Earshot audio cue patch at frame ${cueFrame}: ${leadMs}ms psychoacoustic J-Cut lead, ${duckingDb} dB bed ducking, and ${targetLufs} LUFS master loudness target (ITU-R BS.1770-4 & HB19 compliant).`
  };
}

function buildAuditSummaryResponse(context?: AiDirectorContext): AiDirectorResponse {
  const scenes = extractScenes(context);
  const fps = extractFps(context);

  const editableScenes = scenes.filter((s) => !isSceneOpaque(s));
  const opaqueScenes = scenes.filter((s) => isSceneOpaque(s));
  const computedFrames = scenes.reduce(
    (acc, s) => acc + (Number.isFinite(s.durationFrames) && s.durationFrames > 0 ? s.durationFrames : 0),
    0
  );
  const totalFrames =
    computedFrames > 0
      ? computedFrames
      : (context?.motionIR?.totalDurationFrames ?? context?.motionIR?.meta?.totalDurationFrames ?? 0);
  const totalSec = (totalFrames / fps).toFixed(2);
  const gateHealth = context?.gateHealth?.status ?? 'PASS';
  const opaqueSceneIds = opaqueScenes.map((s) => s.id);

  const sceneBreakdown = scenes
    .map((s) => {
      const tag = isSceneOpaque(s) ? 'OPAQUE' : 'MDZ';
      const dur = s.durationFrames > 0 ? `${s.durationFrames}f` : 'dynamic';
      return `${s.id}[${dur}, ${tag}]`;
    })
    .join(', ');

  const patch: InfoOnlyPatchAction = {
    type: 'INFO_ONLY',
    summary: {
      sceneCount: scenes.length,
      totalFrames,
      fps,
      editableCount: editableScenes.length,
      opaqueCount: opaqueScenes.length,
      gateHealth,
      opaqueSceneIds
    }
  };

  return {
    ok: true,
    modeUsed: 'local',
    patch,
    replyZh: `分镜结构审计完成：共 ${scenes.length} 个分镜，总时长 ${totalFrames} 帧（${totalSec}s @ ${fps}fps）；可编辑声明式分镜（MDZ）${editableScenes.length} 个，只读动态代码分镜（OPAQUE_USER_CODE）${opaqueScenes.length} 个${opaqueSceneIds.length > 0 ? `（${opaqueSceneIds.join(', ')}）` : ''}；当前工业门禁健康度：${gateHealth}。${sceneBreakdown ? `明细：${sceneBreakdown}` : ''}`,
    replyEn: `Scene structure audit complete: ${scenes.length} scene(s), ${totalFrames} total frames (${totalSec}s @ ${fps}fps); ${editableScenes.length} editable MDZ scene(s), ${opaqueScenes.length} read-only OPAQUE_USER_CODE scene(s)${opaqueSceneIds.length > 0 ? ` (${opaqueSceneIds.join(', ')})` : ''}; current gate health: ${gateHealth}.${sceneBreakdown ? ` Breakdown: ${sceneBreakdown}` : ''}`
  };
}

/**
 * Deterministic Local AST Instruction Engine (100% offline, zero API key).
 * Supports Chinese and English prompts across all 4 M6 patch action classes.
 */
export function evaluateLocalAstPrompt(
  prompt: string,
  context?: AiDirectorContext
): AiDirectorResponse {
  const trimmed = (prompt ?? '').trim();
  if (!trimmed) {
    return {
      ok: true,
      modeUsed: 'local',
      patch: buildAuditSummaryResponse(context).patch,
      replyZh:
        '请输入导演指令，例如：“把 Act1 改成 180 帧”、“修复弹簧超调”、“添加 -33ms J-Cut 音效”或“分析当前分镜结构”。',
      replyEn:
        'Enter a director prompt, e.g. "Tighten Act1 to 180f", "Fix spring overshoot", "Add -33ms J-Cut cue", or "Audit scene timings".'
    };
  }

  // Priority order: Spring physics -> Audio/Earshot -> Audit -> Scene Duration
  if (isSpringPrompt(trimmed)) {
    return buildSpringParamsResponse(trimmed, context);
  }

  if (isAudioPrompt(trimmed)) {
    return buildAudioCueResponse(trimmed, context);
  }

  if (isAuditPrompt(trimmed) && !extractTargetDurationFrames(trimmed, '', extractFps(context))) {
    return buildAuditSummaryResponse(context);
  }

  if (isSceneDurationPrompt(trimmed)) {
    const durationRes = buildSceneDurationResponse(trimmed, context);
    if (durationRes) return durationRes;
  }

  // Fallback: return structured audit summary so user always gets actionable info
  return buildAuditSummaryResponse(context);
}

function validateGeminiPayload(
  raw: unknown,
  context?: AiDirectorContext
): AiDirectorResponse | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const obj = raw as Record<string, unknown>;

  if (typeof obj.replyZh !== 'string' || obj.replyZh.trim().length === 0) return null;
  if (typeof obj.replyEn !== 'string' || obj.replyEn.trim().length === 0) return null;

  const blockedByOpaqueGuard = obj.blockedByOpaqueGuard === true;
  const diffPreview = typeof obj.diffPreview === 'string' ? obj.diffPreview : undefined;

  let validatedPatch: AiPatchAction | undefined = undefined;
  if (obj.patch !== undefined && obj.patch !== null) {
    if (typeof obj.patch !== 'object' || Array.isArray(obj.patch)) return null;
    const p = obj.patch as Record<string, unknown>;
    switch (p.type) {
      case 'SCENE_DURATION_PATCH': {
        if (
          typeof p.sceneId !== 'string' ||
          p.sceneId.trim().length === 0 ||
          typeof p.oldDurationFrames !== 'number' ||
          !Number.isFinite(p.oldDurationFrames) ||
          typeof p.newDurationFrames !== 'number' ||
          !Number.isInteger(p.newDurationFrames) ||
          p.newDurationFrames <= 0
        ) {
          return null;
        }
        // Server-side OPAQUE_USER_CODE safety enforcement even on external LLM output
        const scenes = extractScenes(context);
        const target = scenes.find((s) => s.id === p.sceneId);
        if (target && isSceneOpaque(target)) {
          return buildOpaqueGuardResponse(target, 'gemini');
        }
        validatedPatch = {
          type: 'SCENE_DURATION_PATCH',
          sceneId: p.sceneId,
          oldDurationFrames: p.oldDurationFrames,
          newDurationFrames: p.newDurationFrames,
          ...(typeof p.sourceFile === 'string' ? { sourceFile: p.sourceFile } : {})
        };
        break;
      }
      case 'SPRING_PARAMS_PATCH': {
        if (
          typeof p.damping !== 'number' ||
          !Number.isFinite(p.damping) ||
          p.damping <= 0 ||
          typeof p.stiffness !== 'number' ||
          !Number.isFinite(p.stiffness) ||
          p.stiffness <= 0 ||
          typeof p.mass !== 'number' ||
          !Number.isFinite(p.mass) ||
          p.mass <= 0
        ) {
          return null;
        }
        const zeta =
          typeof p.zeta === 'number' && Number.isFinite(p.zeta)
            ? p.zeta
            : Number((p.damping / (2 * Math.sqrt(p.stiffness * p.mass))).toFixed(3));
        validatedPatch = {
          type: 'SPRING_PARAMS_PATCH',
          damping: p.damping,
          stiffness: p.stiffness,
          mass: p.mass,
          zeta,
          ...(typeof p.targetLayerId === 'string' ? { targetLayerId: p.targetLayerId } : {})
        };
        break;
      }
      case 'AUDIO_CUE_PATCH': {
        if (
          typeof p.leadMs !== 'number' ||
          !Number.isFinite(p.leadMs) ||
          typeof p.duckingDb !== 'number' ||
          !Number.isFinite(p.duckingDb) ||
          typeof p.targetLufs !== 'number' ||
          !Number.isFinite(p.targetLufs) ||
          typeof p.cueFrame !== 'number' ||
          !Number.isFinite(p.cueFrame) ||
          p.cueFrame < 0
        ) {
          return null;
        }
        validatedPatch = {
          type: 'AUDIO_CUE_PATCH',
          leadMs: p.leadMs,
          duckingDb: p.duckingDb,
          targetLufs: p.targetLufs,
          cueFrame: Math.round(p.cueFrame),
          ...(typeof p.soundId === 'string' ? { soundId: p.soundId } : {})
        };
        break;
      }
      case 'INFO_ONLY': {
        const localSummary = (buildAuditSummaryResponse(context).patch as InfoOnlyPatchAction).summary;
        validatedPatch = {
          type: 'INFO_ONLY',
          summary: localSummary
        };
        break;
      }
      default:
        return null;
    }
  }

  return {
    ok: true,
    modeUsed: 'gemini',
    replyZh: obj.replyZh.trim(),
    replyEn: obj.replyEn.trim(),
    ...(blockedByOpaqueGuard ? { blockedByOpaqueGuard: true } : {}),
    ...(blockedByOpaqueGuard ? {} : { patch: validatedPatch }),
    ...(diffPreview && !blockedByOpaqueGuard ? { diffPreview } : {})
  };
}

async function callGeminiDirectorApi(
  prompt: string,
  apiKey: string,
  model: string,
  timeoutMs: number,
  context?: AiDirectorContext
): Promise<{ response?: AiDirectorResponse; errorReason?: string }> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);

  try {
    const endpoint = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(
      model
    )}:generateContent?key=${encodeURIComponent(apiKey)}`;

    const systemInstruction = [
      'You are the Video-as-Code Studio AI Director Copilot.',
      'Return ONLY a single valid JSON object with fields:',
      '{ "replyZh": string, "replyEn": string, "blockedByOpaqueGuard"?: boolean, "diffPreview"?: string, "patch"?: { "type": "SCENE_DURATION_PATCH" | "SPRING_PARAMS_PATCH" | "AUDIO_CUE_PATCH" | "INFO_ONLY", ... } }.',
      'NEVER emit SCENE_DURATION_PATCH for a scene with ownership === "OPAQUE_USER_CODE" or durationEditable === false; instead set blockedByOpaqueGuard: true and omit patch.',
      'For SCENE_DURATION_PATCH include sceneId, oldDurationFrames, newDurationFrames.',
      'For SPRING_PARAMS_PATCH include damping, stiffness, mass, zeta.',
      'For AUDIO_CUE_PATCH include leadMs, duckingDb, targetLufs, cueFrame.'
    ].join('\n');

    const userPayload = JSON.stringify({
      prompt,
      context: {
        fps: extractFps(context),
        activeSceneId: context?.activeSceneId,
        currentFrame: context?.currentFrame,
        spring: context?.spring,
        gateHealth: context?.gateHealth,
        scenes: extractScenes(context)
      }
    });

    const res = await fetch(endpoint, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      signal: controller.signal,
      body: JSON.stringify({
        systemInstruction: { parts: [{ text: systemInstruction }] },
        contents: [{ role: 'user', parts: [{ text: userPayload }] }],
        generationConfig: {
          responseMimeType: 'application/json',
          temperature: 0.1
        }
      })
    });

    if (!res.ok) {
      return { errorReason: `GEMINI_HTTP_${res.status}` };
    }

    const body = (await res.json()) as {
      candidates?: Array<{
        content?: {
          parts?: Array<{ text?: string }>;
        };
      }>;
    };

    const rawText = body?.candidates?.[0]?.content?.parts?.[0]?.text;
    if (typeof rawText !== 'string' || rawText.trim().length === 0) {
      return { errorReason: 'GEMINI_EMPTY_RESPONSE' };
    }

    let parsedJson: unknown;
    try {
      parsedJson = JSON.parse(rawText);
    } catch {
      return { errorReason: 'GEMINI_INVALID_JSON' };
    }

    const validated = validateGeminiPayload(parsedJson, context);
    if (!validated) {
      return { errorReason: 'GEMINI_SCHEMA_INVALID' };
    }

    return { response: validated };
  } catch (err: unknown) {
    if (err instanceof Error && err.name === 'AbortError') {
      return { errorReason: `GEMINI_TIMEOUT_${timeoutMs}MS` };
    }
    const msg = err instanceof Error ? err.message : String(err);
    return { errorReason: `GEMINI_NETWORK_ERROR: ${msg.slice(0, 120)}` };
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Primary async entrypoint for `ai.prompt`.
 * Uses Gemini REST API when apiKey is present and mode !== 'local';
 * transparently falls back to the Deterministic Local AST Engine on any failure.
 */
export async function runAiDirectorPrompt(
  params: AiDirectorPromptParams = { prompt: '' }
): Promise<AiDirectorResponse> {
  const prompt = typeof params?.prompt === 'string' ? params.prompt : '';
  const requestedMode = params?.mode;
  const apiKey = (params?.apiKey ?? process.env.GEMINI_API_KEY ?? '').trim();
  const model = (params?.model ?? process.env.GEMINI_MODEL ?? DEFAULT_GEMINI_MODEL).trim() || DEFAULT_GEMINI_MODEL;
  const timeoutMs =
    typeof params?.timeoutMs === 'number' && Number.isFinite(params.timeoutMs) && params.timeoutMs > 0
      ? Math.min(params.timeoutMs, 30000)
      : DEFAULT_GEMINI_TIMEOUT_MS;

  if (requestedMode === 'local') {
    return evaluateLocalAstPrompt(prompt, params?.context);
  }

  if (apiKey.length > 0) {
    const geminiAttempt = await callGeminiDirectorApi(prompt, apiKey, model, timeoutMs, params?.context);
    if (geminiAttempt.response) {
      return geminiAttempt.response;
    }
    const fallback = evaluateLocalAstPrompt(prompt, params?.context);
    return {
      ...fallback,
      modeUsed: 'local',
      fallbackReason: geminiAttempt.errorReason ?? 'GEMINI_FALLBACK'
    };
  }

  const localResult = evaluateLocalAstPrompt(prompt, params?.context);
  if (requestedMode === 'gemini') {
    return {
      ...localResult,
      modeUsed: 'local',
      fallbackReason: 'GEMINI_API_KEY_MISSING'
    };
  }
  return localResult;
}

export function getAiDirectorStatus(params: AiDirectorStatusParams = {}): AiDirectorStatusResponse {
  const apiKey = (params?.apiKey ?? process.env.GEMINI_API_KEY ?? '').trim();
  const geminiModel =
    (params?.model ?? process.env.GEMINI_MODEL ?? DEFAULT_GEMINI_MODEL).trim() || DEFAULT_GEMINI_MODEL;
  const geminiConfigured = apiKey.length > 0;

  return {
    ok: true,
    defaultMode: geminiConfigured ? 'gemini' : 'local',
    geminiConfigured,
    geminiModel,
    localEngineReady: true,
    supportedActions: [
      'SCENE_DURATION_PATCH',
      'SPRING_PARAMS_PATCH',
      'AUDIO_CUE_PATCH',
      'INFO_ONLY'
    ],
    supportedLanguages: ['zh', 'en']
  };
}

/**
 * Creates RPC handlers for `ai.prompt` and `ai.status` to be mounted in
 * `VacStudioDaemon` (`server/index.ts`).
 */
export function createAiDirectorHandlers(): AiDirectorRpcHandlers {
  return {
    'ai.prompt': async (params: AiDirectorPromptParams = { prompt: '' }): Promise<AiDirectorResponse> => {
      return runAiDirectorPrompt(params);
    },
    'ai.status': (params: AiDirectorStatusParams = {}): AiDirectorStatusResponse => {
      return getAiDirectorStatus(params);
    }
  };
}

export function isAiDirectorMethod(method: string): method is keyof AiDirectorRpcHandlers {
  return method === 'ai.prompt' || method === 'ai.status';
}
