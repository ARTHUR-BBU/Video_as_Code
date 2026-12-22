import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  Lock,
  RefreshCw,
  ShieldAlert,
  Sparkles,
  X,
} from '../icons';

export type AiDirectorEngineMode = 'local' | 'gemini';

export interface AiDirectorUiPatch {
  id: string;
  title: string;
  description?: string;
  targetFile?: string;
  diffPreview: string;
  opaqueWarning?: string | null;
  operations?: unknown[];
  payload?: unknown;
}

export interface AiDirectorUiResponse {
  ok?: boolean;
  reply: string;
  mode?: AiDirectorEngineMode;
  patches?: AiDirectorUiPatch[];
  patch?: AiDirectorUiPatch | null;
  warnings?: string[];
  opaqueGuardTriggered?: boolean;
  error?: string;
}

export interface AiChatMessage {
  id: string;
  role: 'user' | 'assistant';
  content: string;
  timestamp: number;
  mode?: AiDirectorEngineMode;
  warnings?: string[];
  opaqueGuardTriggered?: boolean;
  patches?: AiDirectorUiPatch[];
  error?: string;
}

export interface AiDirectorPanelProps {
  locale?: 'zh' | 'en';
  modeLabel?: string;
  onSendPrompt: (
    prompt: string,
    options: { apiKey?: string; mode: 'local' | 'gemini' }
  ) => Promise<AiDirectorUiResponse>;
  onApplyPatch: (
    patch: AiDirectorUiPatch
  ) => Promise<{ ok: boolean; message?: string }> | void;
  className?: string;
}

type PatchCardState = 'idle' | 'applying' | 'applied' | 'dismissed' | 'error';

const SESSION_API_KEY_STORAGE = 'vac_studio.ai_director.gemini_api_key';

const COPY = {
  zh: {
    title: 'Antigravity AI 导演',
    modeLocal: '离线 AST 引擎',
    modeGemini: 'Gemini API 增强',
    apiKeyToggleTooltip: '配置可选 Gemini API Key（仅存 sessionStorage）',
    apiKeyLabel: 'Gemini API Key（可选）',
    apiKeyPlaceholder: '输入 AIza... 启用云端增强，留空则使用离线 AST',
    apiKeyClear: '清除',
    apiKeySessionNote: '仅保存在当前浏览器会话（sessionStorage），永不写入磁盘。',
    quickActionsLabel: '一键导演指令',
    chips: [
      {
        id: 'tighten-act1',
        testId: 'ai-chip-tighten-act1',
        label: '压缩第一幕节奏',
        prompt: '收紧第一幕分镜时长 15%，保持 MDZ 节拍对齐',
      },
      {
        id: 'fix-damping',
        testId: 'ai-chip-fix-damping',
        label: '修复弹簧阻尼',
        prompt: '修复弹簧阻尼过冲，使 HB17 达到临界阻尼无超调',
      },
      {
        id: 'add-jcut',
        testId: 'ai-chip-add-jcut',
        label: '添加 J-Cut 抢拍',
        prompt: '为下一个转场添加 6 帧 Earshot J-Cut 音频抢拍',
      },
      {
        id: 'audit-scenes',
        testId: 'ai-chip-audit-scenes',
        label: '审查全部分镜',
        prompt: '审查全部分镜时长、OPAQUE_USER_CODE 边界与 Anti-Slop 门禁状态',
      },
    ],
    emptyTitle: '随时准备接管 AST 安全编排',
    emptyLead:
      '输入自然语言指令或点击上方快捷筹码，生成可审阅的 AST Patch 预览卡；手写 OPAQUE_USER_CODE 区块受硬保护。',
    thinking: '正在分析 MotionIR 与 AST 边界...',
    opaqueGuardHeader: 'OPAQUE_USER_CODE 保护拦截',
    patchPreviewLabel: 'AST Patch 预览',
    applyPatch: '应用补丁',
    applyingPatch: '应用中...',
    appliedBadge: '已应用',
    dismiss: '忽略',
    dismissedBadge: '已忽略',
    applyFailedFallback: '应用 AST Patch 失败',
    promptPlaceholder: '输入导演指令，例如“缩短开场 20 帧”或“修复 HB17 超调”... (Enter 发送)',
    send: '发送',
    userRole: '你',
    assistantRole: 'AI 导演',
  },
  en: {
    title: 'Antigravity AI Director',
    modeLocal: 'Local AST',
    modeGemini: 'Gemini API Enhanced',
    apiKeyToggleTooltip: 'Configure optional Gemini API Key (sessionStorage only)',
    apiKeyLabel: 'Gemini API Key (Optional)',
    apiKeyPlaceholder: 'Paste AIza... for Gemini enhancement, or leave blank for Local AST',
    apiKeyClear: 'Clear',
    apiKeySessionNote: 'Stored in sessionStorage only — never persisted to disk.',
    quickActionsLabel: 'Quick Director Actions',
    chips: [
      {
        id: 'tighten-act1',
        testId: 'ai-chip-tighten-act1',
        label: 'Tighten Act 1',
        prompt: 'Tighten Act 1 scene pacing by 15% while preserving MDZ beat alignment',
      },
      {
        id: 'fix-damping',
        testId: 'ai-chip-fix-damping',
        label: 'Fix Damping',
        prompt: 'Fix spring overshoot so HB17 reaches critical damping with zero bounce',
      },
      {
        id: 'add-jcut',
        testId: 'ai-chip-add-jcut',
        label: 'Add J-Cut',
        prompt: 'Add a 6-frame Earshot J-Cut audio anticipation lead before the next transition',
      },
      {
        id: 'audit-scenes',
        testId: 'ai-chip-audit-scenes',
        label: 'Audit Scenes',
        prompt: 'Audit all scenes for pacing, OPAQUE_USER_CODE boundaries, and Anti-Slop gates',
      },
    ],
    emptyTitle: 'Ready for AST-Safe Choreography',
    emptyLead:
      'Enter a prompt or pick a quick chip to preview structured AST patches. Hand-authored OPAQUE_USER_CODE zones are strictly guarded.',
    thinking: 'Analyzing MotionIR & AST boundaries...',
    opaqueGuardHeader: 'OPAQUE_USER_CODE Guard',
    patchPreviewLabel: 'AST Patch Preview',
    applyPatch: 'Apply Patch',
    applyingPatch: 'Applying...',
    appliedBadge: 'Applied',
    dismiss: 'Dismiss',
    dismissedBadge: 'Dismissed',
    applyFailedFallback: 'Failed to apply AST patch',
    promptPlaceholder: 'Ask AI Director (e.g. "Tighten Act 1 by 20f" or "Fix HB17")... (Enter)',
    send: 'Send',
    userRole: 'You',
    assistantRole: 'AI Director',
  },
} as const;

const GearIcon: React.FC<{ className?: string }> = ({ className = 'w-3.5 h-3.5' }) => (
  <svg
    viewBox="0 0 24 24"
    fill="none"
    stroke="currentColor"
    strokeWidth="2"
    strokeLinecap="round"
    strokeLinejoin="round"
    className={className}
  >
    <circle cx="12" cy="12" r="3" />
    <path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 1 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 1 1-4 0v-.09A1.65 1.65 0 0 0 9 19.4a1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 1 1-2.83-2.83l.06-.06a1.65 1.65 0 0 0 .33-1.82 1.65 1.65 0 0 0-1.51-1H3a2 2 0 1 1 0-4h.09A1.65 1.65 0 0 0 4.6 9a1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 1 1 2.83-2.83l.06.06a1.65 1.65 0 0 0 1.82.33H9a1.65 1.65 0 0 0 1-1.51V3a2 2 0 1 1 4 0v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 1 1 2.83 2.83l-.06.06a1.65 1.65 0 0 0-.33 1.82V9a1.65 1.65 0 0 0 1.51 1H21a2 2 0 1 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1Z" />
  </svg>
);

const SendArrowIcon: React.FC<{ className?: string }> = ({ className = 'w-3.5 h-3.5' }) => (
  <svg
    viewBox="0 0 24 24"
    fill="none"
    stroke="currentColor"
    strokeWidth="2"
    strokeLinecap="round"
    strokeLinejoin="round"
    className={className}
  >
    <path d="m22 2-7 20-4-9-9-4Z" />
    <path d="M22 2 11 13" />
  </svg>
);

function readSessionApiKey(): string {
  try {
    if (typeof window !== 'undefined' && window.sessionStorage) {
      return window.sessionStorage.getItem(SESSION_API_KEY_STORAGE) || '';
    }
  } catch {
    // Ignore storage access errors in restricted sandboxes
  }
  return '';
}

function writeSessionApiKey(value: string): void {
  try {
    if (typeof window !== 'undefined' && window.sessionStorage) {
      if (value) {
        window.sessionStorage.setItem(SESSION_API_KEY_STORAGE, value);
      } else {
        window.sessionStorage.removeItem(SESSION_API_KEY_STORAGE);
      }
    }
  } catch {
    // Ignore storage access errors in restricted sandboxes
  }
}

function makeMessageId(prefix: string): string {
  return `${prefix}-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
}

function renderDiffPreview(diffPreview: string): React.ReactNode {
  const lines = diffPreview.split('\n');
  return lines.map((line, index) => {
    let style: React.CSSProperties = { color: 'var(--vac-text-secondary, #A1A1AA)' };
    if (line.startsWith('+') && !line.startsWith('+++')) {
      style = {
        backgroundColor: 'rgba(48, 209, 88, 0.12)',
        color: '#7CE395',
      };
    } else if (line.startsWith('-') && !line.startsWith('---')) {
      style = {
        backgroundColor: 'rgba(255, 69, 58, 0.12)',
        color: '#FF8A80',
      };
    } else if (line.startsWith('@@')) {
      style = {
        color: '#64D2FF',
      };
    }

    return (
      <div key={index} style={style} className="px-1.5 leading-[1.45] whitespace-pre">
        {line || ' '}
      </div>
    );
  });
}

export const AiDirectorPanel: React.FC<AiDirectorPanelProps> = ({
  locale = 'zh',
  modeLabel,
  onSendPrompt,
  onApplyPatch,
  className = '',
}) => {
  const t = COPY[locale];
  const [apiKey, setApiKey] = useState<string>(() => readSessionApiKey());
  const [apiKeyDrawerOpen, setApiKeyDrawerOpen] = useState<boolean>(false);
  const [messages, setMessages] = useState<AiChatMessage[]>([]);
  const [promptInput, setPromptInput] = useState<string>('');
  const [isSending, setIsSending] = useState<boolean>(false);
  const [patchStates, setPatchStates] = useState<Record<string, PatchCardState>>({});
  const [patchNotices, setPatchNotices] = useState<Record<string, string>>({});

  const messagesEndRef = useRef<HTMLDivElement | null>(null);

  const effectiveMode: AiDirectorEngineMode = apiKey.trim().length > 0 ? 'gemini' : 'local';
  const activeModePillLabel = useMemo(() => {
    if (effectiveMode === 'gemini') return t.modeGemini;
    return modeLabel || t.modeLocal;
  }, [effectiveMode, modeLabel, t.modeGemini, t.modeLocal]);

  useEffect(() => {
    messagesEndRef.current?.scrollIntoView({ behavior: 'smooth', block: 'end' });
  }, [messages, isSending]);

  const handleApiKeyChange = useCallback((nextKey: string) => {
    setApiKey(nextKey);
    writeSessionApiKey(nextKey);
  }, []);

  const submitPrompt = useCallback(
    async (rawPrompt: string) => {
      const prompt = rawPrompt.trim();
      if (!prompt || isSending) return;

      const userMsg: AiChatMessage = {
        id: makeMessageId('user'),
        role: 'user',
        content: prompt,
        timestamp: Date.now(),
        mode: effectiveMode,
      };

      setMessages((prev) => [...prev, userMsg]);
      setPromptInput('');
      setIsSending(true);

      try {
        const trimmedKey = apiKey.trim();
        const res = await onSendPrompt(prompt, {
          apiKey: trimmedKey || undefined,
          mode: effectiveMode,
        });

        const normalizedPatches: AiDirectorUiPatch[] = [];
        if (Array.isArray(res.patches)) {
          normalizedPatches.push(...res.patches);
        }
        if (
          res.patch &&
          !normalizedPatches.some((existing) => existing.id === res.patch?.id)
        ) {
          normalizedPatches.push(res.patch);
        }

        const assistantMsg: AiChatMessage = {
          id: makeMessageId('assistant'),
          role: 'assistant',
          content: res.reply || res.error || '',
          timestamp: Date.now(),
          mode: res.mode ?? effectiveMode,
          warnings: res.warnings,
          opaqueGuardTriggered: res.opaqueGuardTriggered,
          patches: normalizedPatches.length > 0 ? normalizedPatches : undefined,
          error: res.ok === false ? res.error || res.reply : res.error,
        };

        setMessages((prev) => [...prev, assistantMsg]);
      } catch (err) {
        const errText = err instanceof Error ? err.message : String(err);
        setMessages((prev) => [
          ...prev,
          {
            id: makeMessageId('assistant-err'),
            role: 'assistant',
            content: errText,
            timestamp: Date.now(),
            mode: effectiveMode,
            error: errText,
          },
        ]);
      } finally {
        setIsSending(false);
      }
    },
    [apiKey, effectiveMode, isSending, onSendPrompt]
  );

  const handleApplyPatch = useCallback(
    async (patch: AiDirectorUiPatch) => {
      const currentState = patchStates[patch.id];
      if (currentState === 'applying' || currentState === 'applied') return;

      setPatchStates((prev) => ({ ...prev, [patch.id]: 'applying' }));
      setPatchNotices((prev) => {
        const next = { ...prev };
        delete next[patch.id];
        return next;
      });

      try {
        const res = await onApplyPatch(patch);
        if (res && res.ok === false) {
          setPatchStates((prev) => ({ ...prev, [patch.id]: 'error' }));
          setPatchNotices((prev) => ({
            ...prev,
            [patch.id]: res.message || t.applyFailedFallback,
          }));
        } else {
          setPatchStates((prev) => ({ ...prev, [patch.id]: 'applied' }));
          if (res?.message) {
            setPatchNotices((prev) => ({ ...prev, [patch.id]: res.message as string }));
          }
        }
      } catch (err) {
        setPatchStates((prev) => ({ ...prev, [patch.id]: 'error' }));
        setPatchNotices((prev) => ({
          ...prev,
          [patch.id]: err instanceof Error ? err.message : String(err),
        }));
      }
    },
    [onApplyPatch, patchStates, t.applyFailedFallback]
  );

  const handleDismissPatch = useCallback((patchId: string) => {
    setPatchStates((prev) => ({ ...prev, [patchId]: 'dismissed' }));
  }, []);

  const handleInputKeyDown = useCallback(
    (e: React.KeyboardEvent<HTMLTextAreaElement>) => {
      if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
        e.preventDefault();
        void submitPrompt(promptInput);
      }
    },
    [promptInput, submitPrompt]
  );

  return (
    <section
      data-testid="ai-director-panel"
      style={{
        backgroundColor: 'var(--vac-bg-surface, #14161B)',
        color: 'var(--vac-text-primary, #F5F5F7)',
      }}
      className={`flex-1 min-h-0 flex flex-col overflow-hidden text-xs ${className}`.trim()}
    >
      {/* Engine Mode Header Bar */}
      <div
        style={{
          backgroundColor: 'var(--vac-bg-elevated, #1C1F26)',
          borderColor: 'var(--vac-border-hairline, rgba(255, 255, 255, 0.08))',
        }}
        className="px-2.5 py-2 border-b space-y-2 shrink-0"
      >
        <div className="flex items-center justify-between gap-1.5">
          <div className="flex items-center gap-1.5 min-w-0">
            <Sparkles
              className="w-3.5 h-3.5 shrink-0"
              style={{ color: 'var(--vac-accent-blue, #0A84FF)' }}
            />
            <span className="text-[11.5px] font-semibold text-white/95 truncate">
              {t.title}
            </span>
          </div>

          <div className="flex items-center gap-1 shrink-0">
            <span
              data-engine-mode={effectiveMode}
              style={
                effectiveMode === 'gemini'
                  ? {
                      backgroundColor: 'var(--vac-accent-blue-soft, rgba(10, 132, 255, 0.16))',
                      borderColor: 'rgba(10, 132, 255, 0.42)',
                      color: '#64D2FF',
                    }
                  : {
                      backgroundColor: 'var(--vac-accent-green-soft, rgba(48, 209, 88, 0.15))',
                      borderColor: 'rgba(48, 209, 88, 0.35)',
                      color: 'var(--vac-accent-green, #30D158)',
                    }
              }
              className="px-2 py-0.5 rounded-full border font-mono text-[9.5px] font-semibold whitespace-nowrap"
            >
              {activeModePillLabel}
            </span>

            <button
              type="button"
              data-testid="ai-apikey-toggle"
              title={t.apiKeyToggleTooltip}
              aria-expanded={apiKeyDrawerOpen}
              onClick={() => setApiKeyDrawerOpen((open) => !open)}
              style={
                apiKeyDrawerOpen
                  ? {
                      backgroundColor: 'var(--vac-bg-active, rgba(255, 255, 255, 0.095))',
                      color: 'var(--vac-text-primary, #F5F5F7)',
                    }
                  : undefined
              }
              className="w-6 h-6 rounded-lg flex items-center justify-center text-white/60 hover:text-white hover:bg-white/10 transition-colors cursor-pointer"
            >
              <GearIcon className="w-3.5 h-3.5" />
            </button>
          </div>
        </div>

        {/* Collapsible Session-Only API Key Drawer */}
        {apiKeyDrawerOpen && (
          <div
            style={{
              backgroundColor: 'var(--vac-bg-surface, #14161B)',
              borderColor: 'var(--vac-border-hairline, rgba(255, 255, 255, 0.08))',
            }}
            className="p-2 rounded-lg border space-y-1.5"
          >
            <div className="flex items-center justify-between gap-2 text-[10px]">
              <label
                htmlFor="vac-ai-apikey-input"
                className="font-medium text-white/80"
              >
                {t.apiKeyLabel}
              </label>
              {apiKey && (
                <button
                  type="button"
                  onClick={() => handleApiKeyChange('')}
                  className="text-[9.5px] text-white/50 hover:text-white cursor-pointer"
                >
                  {t.apiKeyClear}
                </button>
              )}
            </div>
            <input
              id="vac-ai-apikey-input"
              data-testid="ai-apikey-input"
              type="password"
              value={apiKey}
              onChange={(e) => handleApiKeyChange(e.target.value)}
              placeholder={t.apiKeyPlaceholder}
              autoComplete="off"
              style={{
                backgroundColor: 'var(--vac-bg-canvas, #0D0E11)',
                borderColor: 'var(--vac-border-hairline, rgba(255, 255, 255, 0.08))',
                color: 'var(--vac-text-primary, #F5F5F7)',
              }}
              className="w-full px-2 py-1 rounded-md border font-mono text-[10.5px] outline-none focus:border-[#0A84FF] select-text placeholder:text-white/30"
            />
            <div
              className="text-[9.5px] leading-snug"
              style={{ color: 'var(--vac-text-muted, #71717A)' }}
            >
              {t.apiKeySessionNote}
            </div>
          </div>
        )}

        {/* Quick Action Chips */}
        <div className="space-y-1">
          <div
            className="text-[9.5px] font-semibold uppercase tracking-wider"
            style={{ color: 'var(--vac-text-muted, #71717A)' }}
          >
            {t.quickActionsLabel}
          </div>
          <div className="flex flex-wrap gap-1">
            {t.chips.map((chip) => (
              <button
                key={chip.id}
                type="button"
                data-testid={chip.testId}
                disabled={isSending}
                onClick={() => void submitPrompt(chip.prompt)}
                style={{
                  backgroundColor: 'var(--vac-bg-surface, #14161B)',
                  borderColor: 'var(--vac-border-hairline, rgba(255, 255, 255, 0.08))',
                  color: 'var(--vac-text-primary, #F5F5F7)',
                }}
                className={`px-2 py-1 rounded-full border text-[10px] font-medium transition-colors ${
                  isSending
                    ? 'opacity-50 cursor-not-allowed'
                    : 'cursor-pointer hover:border-[#0A84FF]/60 hover:bg-white/5'
                }`}
              >
                {chip.label}
              </button>
            ))}
          </div>
        </div>
      </div>

      {/* Chat Message List */}
      <div
        data-testid="ai-chat-messages"
        className="flex-1 min-h-0 overflow-y-auto p-2.5 space-y-2.5 select-text"
      >
        {messages.length === 0 ? (
          <div
            style={{
              backgroundColor: 'var(--vac-bg-elevated, #1C1F26)',
              borderColor: 'var(--vac-border-hairline, rgba(255, 255, 255, 0.08))',
            }}
            className="p-3 rounded-xl border space-y-1.5 text-center my-2"
          >
            <div className="inline-flex items-center justify-center w-7 h-7 rounded-full mx-auto bg-[#0A84FF]/15">
              <Sparkles
                className="w-3.5 h-3.5"
                style={{ color: 'var(--vac-accent-blue, #0A84FF)' }}
              />
            </div>
            <div className="text-[11.5px] font-semibold text-white/95">
              {t.emptyTitle}
            </div>
            <p
              className="text-[10.5px] leading-relaxed m-0"
              style={{ color: 'var(--vac-text-secondary, #A1A1AA)' }}
            >
              {t.emptyLead}
            </p>
          </div>
        ) : (
          messages.map((msg) => {
            const isUser = msg.role === 'user';
            const hasOpaqueWarning =
              Boolean(msg.opaqueGuardTriggered) ||
              Boolean(msg.warnings && msg.warnings.length > 0);

            return (
              <div
                key={msg.id}
                className={`flex flex-col gap-1.5 ${isUser ? 'items-end' : 'items-start'}`}
              >
                <div
                  style={
                    isUser
                      ? {
                          backgroundColor:
                            'var(--vac-accent-blue-soft, rgba(10, 132, 255, 0.16))',
                          borderColor: 'rgba(10, 132, 255, 0.36)',
                        }
                      : {
                          backgroundColor: 'var(--vac-bg-elevated, #1C1F26)',
                          borderColor:
                            'var(--vac-border-hairline, rgba(255, 255, 255, 0.08))',
                        }
                  }
                  className={`max-w-[96%] w-full rounded-xl border p-2.5 space-y-2 ${
                    isUser ? 'ml-auto max-w-[88%]' : ''
                  }`}
                >
                  {/* Role Header */}
                  <div className="flex items-center justify-between gap-2 text-[9.5px]">
                    <span
                      className="font-semibold"
                      style={{
                        color: isUser
                          ? '#64D2FF'
                          : 'var(--vac-text-secondary, #A1A1AA)',
                      }}
                    >
                      {isUser ? t.userRole : t.assistantRole}
                    </span>
                    {!isUser && msg.mode && (
                      <span
                        className="font-mono text-[9px]"
                        style={{ color: 'var(--vac-text-muted, #71717A)' }}
                      >
                        {msg.mode === 'gemini' ? 'Gemini' : 'AST'}
                      </span>
                    )}
                  </div>

                  {/* Message Content */}
                  {msg.content && (
                    <div className="text-[11px] leading-relaxed text-white/90 whitespace-pre-wrap break-words">
                      {msg.content}
                    </div>
                  )}

                  {/* Error Notice */}
                  {msg.error && msg.error !== msg.content && (
                    <div
                      style={{
                        backgroundColor:
                          'var(--vac-accent-red-soft, rgba(255, 69, 58, 0.16))',
                        borderColor: 'rgba(255, 69, 58, 0.38)',
                        color: '#FFD3D0',
                      }}
                      className="p-2 rounded-lg border flex items-start gap-1.5 text-[10px]"
                    >
                      <AlertTriangle
                        className="w-3 h-3 shrink-0 mt-0.5"
                        style={{ color: 'var(--vac-accent-red, #FF453A)' }}
                      />
                      <span className="break-words">{msg.error}</span>
                    </div>
                  )}

                  {/* OPAQUE_USER_CODE Guard Warnings */}
                  {hasOpaqueWarning && (
                    <div
                      data-testid="ai-opaque-guard-banner"
                      style={{
                        backgroundColor:
                          'var(--vac-accent-amber-soft, rgba(255, 214, 10, 0.14))',
                        borderColor: 'rgba(255, 214, 10, 0.38)',
                      }}
                      className="p-2 rounded-lg border space-y-1"
                    >
                      <div
                        className="flex items-center gap-1.5 text-[10px] font-mono font-semibold"
                        style={{ color: 'var(--vac-accent-amber, #FFD60A)' }}
                      >
                        <ShieldAlert className="w-3.5 h-3.5 shrink-0" />
                        <span>{t.opaqueGuardHeader}</span>
                      </div>
                      {msg.warnings?.map((warn, idx) => (
                        <div
                          key={idx}
                          className="text-[10px] leading-snug text-[#FFE58F] break-words"
                        >
                          {warn}
                        </div>
                      ))}
                    </div>
                  )}

                  {/* Structured AST Patch Preview Cards */}
                  {msg.patches && msg.patches.length > 0 && (
                    <div className="space-y-2 pt-0.5">
                      {msg.patches.map((patch) => {
                        const cardState = patchStates[patch.id] ?? 'idle';
                        const notice = patchNotices[patch.id];

                        return (
                          <div
                            key={patch.id}
                            data-patch-id={patch.id}
                            data-patch-state={cardState}
                            style={{
                              backgroundColor: 'var(--vac-bg-surface, #14161B)',
                              borderColor:
                                cardState === 'applied'
                                  ? 'rgba(48, 209, 88, 0.42)'
                                  : 'var(--vac-border-strong, rgba(255, 255, 255, 0.14))',
                            }}
                            className={`rounded-lg border overflow-hidden ${
                              cardState === 'dismissed' ? 'opacity-55' : ''
                            }`}
                          >
                            {/* Patch Header */}
                            <div
                              style={{
                                borderColor:
                                  'var(--vac-border-hairline, rgba(255, 255, 255, 0.08))',
                              }}
                              className="px-2 py-1.5 border-b flex items-center justify-between gap-2"
                            >
                              <div className="min-w-0">
                                <div className="text-[10.5px] font-semibold text-white/95 truncate">
                                  {patch.title || t.patchPreviewLabel}
                                </div>
                                {patch.targetFile && (
                                  <div
                                    className="text-[9.5px] font-mono truncate"
                                    style={{
                                      color: 'var(--vac-text-muted, #71717A)',
                                    }}
                                  >
                                    {patch.targetFile}
                                  </div>
                                )}
                              </div>

                              {cardState === 'applied' && (
                                <span
                                  style={{
                                    backgroundColor:
                                      'var(--vac-accent-green-soft, rgba(48, 209, 88, 0.15))',
                                    color: 'var(--vac-accent-green, #30D158)',
                                  }}
                                  className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded-full text-[9.5px] font-mono font-semibold shrink-0"
                                >
                                  <CheckCircle2 className="w-2.5 h-2.5" />
                                  <span>{t.appliedBadge}</span>
                                </span>
                              )}

                              {cardState === 'dismissed' && (
                                <span
                                  style={{
                                    color: 'var(--vac-text-muted, #71717A)',
                                  }}
                                  className="text-[9.5px] font-mono shrink-0"
                                >
                                  {t.dismissedBadge}
                                </span>
                              )}
                            </div>

                            {patch.description && (
                              <div
                                className="px-2 pt-1.5 text-[10px] leading-snug"
                                style={{
                                  color: 'var(--vac-text-secondary, #A1A1AA)',
                                }}
                              >
                                {patch.description}
                              </div>
                            )}

                            {/* Patch-level OPAQUE Warning */}
                            {patch.opaqueWarning && (
                              <div
                                style={{
                                  backgroundColor:
                                    'var(--vac-accent-amber-soft, rgba(255, 214, 10, 0.12))',
                                  borderColor: 'rgba(255, 214, 10, 0.35)',
                                }}
                                className="mx-2 mt-1.5 p-1.5 rounded-md border flex items-start gap-1.5 text-[9.5px] text-[#FFE58F]"
                              >
                                <Lock
                                  className="w-3 h-3 shrink-0 mt-0.5"
                                  style={{
                                    color: 'var(--vac-accent-amber, #FFD60A)',
                                  }}
                                />
                                <span>{patch.opaqueWarning}</span>
                              </div>
                            )}

                            {/* Monospace Diff Preview */}
                            <div
                              style={{
                                backgroundColor: 'var(--vac-bg-canvas, #0D0E11)',
                                borderColor:
                                  'var(--vac-border-hairline, rgba(255, 255, 255, 0.08))',
                                fontFamily: 'var(--vac-font-mono)',
                              }}
                              className="m-2 rounded-md border py-1.5 text-[10px] overflow-x-auto max-h-40 overflow-y-auto"
                            >
                              {renderDiffPreview(patch.diffPreview)}
                            </div>

                            {/* Status Notice */}
                            {notice && (
                              <div
                                className="px-2 pb-1.5 text-[9.5px] font-mono"
                                style={{
                                  color:
                                    cardState === 'error'
                                      ? 'var(--vac-accent-red, #FF453A)'
                                      : 'var(--vac-accent-green, #30D158)',
                                }}
                              >
                                {notice}
                              </div>
                            )}

                            {/* Action Buttons */}
                            {cardState !== 'dismissed' && (
                              <div
                                style={{
                                  borderColor:
                                    'var(--vac-border-hairline, rgba(255, 255, 255, 0.08))',
                                }}
                                className="px-2 py-1.5 border-t flex items-center gap-1.5"
                              >
                                <button
                                  type="button"
                                  data-testid="ai-apply-patch-btn"
                                  disabled={
                                    cardState === 'applying' || cardState === 'applied'
                                  }
                                  onClick={() => void handleApplyPatch(patch)}
                                  style={
                                    cardState === 'applied'
                                      ? {
                                          backgroundColor:
                                            'var(--vac-accent-green-soft, rgba(48, 209, 88, 0.15))',
                                          borderColor: 'rgba(48, 209, 88, 0.35)',
                                          color: 'var(--vac-accent-green, #30D158)',
                                        }
                                      : {
                                          backgroundColor:
                                            'var(--vac-accent-blue, #0A84FF)',
                                          borderColor: 'rgba(10, 132, 255, 0.6)',
                                          color: '#FFFFFF',
                                        }
                                  }
                                  className={`flex-1 inline-flex items-center justify-center gap-1 px-2 py-1 rounded-md border text-[10px] font-semibold transition-opacity ${
                                    cardState === 'applying' || cardState === 'applied'
                                      ? 'cursor-default opacity-85'
                                      : 'cursor-pointer hover:opacity-90'
                                  }`}
                                >
                                  {cardState === 'applying' && (
                                    <RefreshCw className="w-2.5 h-2.5 animate-spin" />
                                  )}
                                  {cardState === 'applied' && (
                                    <CheckCircle2 className="w-2.5 h-2.5" />
                                  )}
                                  <span>
                                    {cardState === 'applying'
                                      ? t.applyingPatch
                                      : cardState === 'applied'
                                        ? t.appliedBadge
                                        : t.applyPatch}
                                  </span>
                                </button>

                                {cardState !== 'applied' && (
                                  <button
                                    type="button"
                                    disabled={cardState === 'applying'}
                                    onClick={() => handleDismissPatch(patch.id)}
                                    style={{
                                      backgroundColor:
                                        'var(--vac-bg-elevated, #1C1F26)',
                                      borderColor:
                                        'var(--vac-border-hairline, rgba(255, 255, 255, 0.08))',
                                      color: 'var(--vac-text-secondary, #A1A1AA)',
                                    }}
                                    className="inline-flex items-center justify-center gap-1 px-2 py-1 rounded-md border text-[10px] hover:text-white hover:bg-white/10 transition-colors cursor-pointer"
                                  >
                                    <X className="w-2.5 h-2.5" />
                                    <span>{t.dismiss}</span>
                                  </button>
                                )}
                              </div>
                            )}
                          </div>
                        );
                      })}
                    </div>
                  )}
                </div>
              </div>
            );
          })
        )}

        {isSending && (
          <div
            style={{
              backgroundColor: 'var(--vac-bg-elevated, #1C1F26)',
              borderColor: 'var(--vac-border-hairline, rgba(255, 255, 255, 0.08))',
              color: 'var(--vac-text-secondary, #A1A1AA)',
            }}
            className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-xl border text-[10.5px]"
          >
            <RefreshCw
              className="w-3 h-3 animate-spin shrink-0"
              style={{ color: 'var(--vac-accent-blue, #0A84FF)' }}
            />
            <span>{t.thinking}</span>
          </div>
        )}

        <div ref={messagesEndRef} />
      </div>

      {/* Bottom Prompt Input Bar */}
      <div
        style={{
          backgroundColor: 'var(--vac-bg-elevated, #1C1F26)',
          borderColor: 'var(--vac-border-hairline, rgba(255, 255, 255, 0.08))',
        }}
        className="p-2.5 border-t shrink-0"
      >
        <div
          style={{
            backgroundColor: 'var(--vac-bg-canvas, #0D0E11)',
            borderColor: 'var(--vac-border-strong, rgba(255, 255, 255, 0.14))',
          }}
          className="rounded-xl border p-1.5 flex items-end gap-1.5 focus-within:border-[#0A84FF]"
        >
          <textarea
            data-testid="ai-prompt-input"
            rows={2}
            value={promptInput}
            onChange={(e) => setPromptInput(e.target.value)}
            onKeyDown={handleInputKeyDown}
            disabled={isSending}
            placeholder={t.promptPlaceholder}
            style={{
              color: 'var(--vac-text-primary, #F5F5F7)',
            }}
            className="flex-1 min-w-0 bg-transparent text-[11px] leading-snug resize-none outline-none border-0 px-1 py-0.5 select-text placeholder:text-white/30"
          />
          <button
            type="button"
            data-testid="ai-send-btn"
            disabled={isSending || promptInput.trim().length === 0}
            onClick={() => void submitPrompt(promptInput)}
            style={
              !isSending && promptInput.trim().length > 0
                ? {
                    backgroundColor: 'var(--vac-accent-blue, #0A84FF)',
                    color: '#FFFFFF',
                  }
                : {
                    backgroundColor: 'var(--vac-bg-elevated, #1C1F26)',
                    color: 'var(--vac-text-muted, #71717A)',
                  }
            }
            className={`px-2.5 py-1.5 rounded-lg text-[10.5px] font-semibold inline-flex items-center gap-1 shrink-0 transition-opacity ${
              !isSending && promptInput.trim().length > 0
                ? 'cursor-pointer hover:opacity-90'
                : 'cursor-not-allowed opacity-60'
            }`}
          >
            <SendArrowIcon className="w-3 h-3" />
            <span>{t.send}</span>
          </button>
        </div>
      </div>
    </section>
  );
};

export default AiDirectorPanel;
