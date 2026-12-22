import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  Code2,
  Lock,
  RefreshCw,
  RotateCcw,
} from '../icons';

export type LiveCodeAstStatus = 'CLEAN' | 'DIRTY' | 'SAVING' | 'SYNTAX_ERROR';

export interface LiveCodeEditorPanelProps {
  sourceCode: string;
  filePath?: string;
  astStatus?: LiveCodeAstStatus;
  syntaxError?: string | null;
  locale?: 'zh' | 'en';
  onSaveSource: (nextSource: string) => Promise<{ ok: boolean; error?: string }> | void;
  onChangeDraft?: (draft: string) => void;
  className?: string;
}

const COPY = {
  zh: {
    defaultFile: 'Composition.tsx',
    saveSync: '保存同步',
    saving: '同步中...',
    revert: '还原',
    saveTooltip: '保存源码并同步 AST (Ctrl+S)',
    revertTooltip: '放弃未保存修改并还原到磁盘版本',
    errorTitle: 'AST 语法校验失败（草稿已保留）',
    mdzLabel: '@vac:managed (MDZ)',
    opaqueLabel: 'OPAQUE_USER_CODE',
    linesUnit: '行',
    totalLines: '总计',
    statusHint: {
      CLEAN: '已同步',
      DIRTY: '未保存',
      SAVING: '同步中',
      SYNTAX_ERROR: '语法错误',
    },
    placeholder: '// 在此直接编辑 TSX 源码，按 Ctrl+S 保存并触发双向 AST 同步...',
  },
  en: {
    defaultFile: 'Composition.tsx',
    saveSync: 'Save & Sync',
    saving: 'Saving...',
    revert: 'Revert',
    saveTooltip: 'Save source and sync AST (Ctrl+S)',
    revertTooltip: 'Discard unsaved edits and revert to synced source',
    errorTitle: 'AST Syntax Error (draft preserved)',
    mdzLabel: '@vac:managed (MDZ)',
    opaqueLabel: 'OPAQUE_USER_CODE',
    linesUnit: 'lines',
    totalLines: 'Total',
    statusHint: {
      CLEAN: 'Synced',
      DIRTY: 'Unsaved',
      SAVING: 'Syncing',
      SYNTAX_ERROR: 'Syntax Error',
    },
    placeholder: '// Edit TSX source directly. Press Ctrl+S to save and trigger AST sync...',
  },
} as const;

interface OwnershipLineStats {
  totalLines: number;
  managedLines: number;
  opaqueLines: number;
}

function getFileBasename(filePath?: string, fallback = 'Composition.tsx'): string {
  if (!filePath || !filePath.trim()) return fallback;
  const parts = filePath.trim().split(/[\\/]/);
  return parts[parts.length - 1] || fallback;
}

function analyzeOwnershipLines(source: string): OwnershipLineStats {
  const lines = source.length === 0 ? [''] : source.split('\n');
  let managedLines = 0;
  let opaqueLines = 0;
  let zone: 'neutral' | 'managed' | 'opaque' = 'neutral';

  for (const rawLine of lines) {
    const line = rawLine.trim();

    if (/@vac:opaque-end|OPAQUE_USER_CODE_END/i.test(line)) {
      opaqueLines += 1;
      zone = 'neutral';
      continue;
    }

    if (/@vac:managed-end|MANAGED_END/i.test(line)) {
      managedLines += 1;
      zone = 'neutral';
      continue;
    }

    if (/OPAQUE_USER_CODE|@vac:opaque|opaque\s+procedural/i.test(line)) {
      opaqueLines += 1;
      zone = 'opaque';
      continue;
    }

    if (/<Sequence\b[^>]*durationInFrames=\{(?!\s*\d+\s*\})/.test(line)) {
      opaqueLines += 1;
      zone = 'opaque';
      continue;
    }

    if (/@vac:managed|MANAGED_DECLARATIVE/i.test(line)) {
      managedLines += 1;
      zone = 'managed';
      continue;
    }

    if (zone === 'opaque') {
      opaqueLines += 1;
    } else if (zone === 'managed') {
      managedLines += 1;
    }

    if (/<\/Sequence>/i.test(line)) {
      zone = 'neutral';
    }
  }

  return {
    totalLines: lines.length,
    managedLines,
    opaqueLines,
  };
}

const SaveDiskIcon: React.FC<{ className?: string }> = ({ className = 'w-3 h-3' }) => (
  <svg
    viewBox="0 0 24 24"
    fill="none"
    stroke="currentColor"
    strokeWidth="2"
    strokeLinecap="round"
    strokeLinejoin="round"
    className={className}
  >
    <path d="M19 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h11l5 5v11a2 2 0 0 1-2 2z" />
    <polyline points="17 21 17 13 7 13 7 21" />
    <polyline points="7 3 7 8 15 8" />
  </svg>
);

export const LiveCodeEditorPanel: React.FC<LiveCodeEditorPanelProps> = ({
  sourceCode,
  filePath,
  astStatus,
  syntaxError,
  locale = 'zh',
  onSaveSource,
  onChangeDraft,
  className = '',
}) => {
  const t = COPY[locale];
  const [draft, setDraft] = useState<string>(sourceCode);
  const [isSaving, setIsSaving] = useState<boolean>(false);
  const [localError, setLocalError] = useState<string | null>(null);

  const lastSyncedSourceRef = useRef<string>(sourceCode);
  const draftRef = useRef<string>(draft);
  const textareaRef = useRef<HTMLTextAreaElement | null>(null);
  const gutterRef = useRef<HTMLDivElement | null>(null);

  draftRef.current = draft;

  // Sync external sourceCode updates (e.g., timeline drag or project.fileChanged)
  // whenever the user does not have unsaved local edits.
  useEffect(() => {
    if (sourceCode !== lastSyncedSourceRef.current) {
      const wasDirty = draftRef.current !== lastSyncedSourceRef.current;
      lastSyncedSourceRef.current = sourceCode;
      if (!wasDirty) {
        setDraft(sourceCode);
        setLocalError(null);
      }
    }
  }, [sourceCode]);

  const isDirty = draft !== sourceCode;
  const effectiveError = syntaxError || localError || null;

  const effectiveStatus: LiveCodeAstStatus = useMemo(() => {
    if (isSaving || astStatus === 'SAVING') return 'SAVING';
    if (effectiveError || astStatus === 'SYNTAX_ERROR') return 'SYNTAX_ERROR';
    if (isDirty || astStatus === 'DIRTY') return 'DIRTY';
    return 'CLEAN';
  }, [isSaving, astStatus, effectiveError, isDirty]);

  const basename = useMemo(
    () => getFileBasename(filePath, t.defaultFile),
    [filePath, t.defaultFile]
  );

  const stats = useMemo(() => analyzeOwnershipLines(draft), [draft]);

  const lineNumbers = useMemo(() => {
    const count = Math.max(1, stats.totalLines);
    return Array.from({ length: count }, (_, idx) => idx + 1);
  }, [stats.totalLines]);

  const handleDraftChange = useCallback(
    (next: string) => {
      setDraft(next);
      if (localError) {
        setLocalError(null);
      }
      onChangeDraft?.(next);
    },
    [localError, onChangeDraft]
  );

  const handleSave = useCallback(async () => {
    if (isSaving) return;
    setIsSaving(true);
    setLocalError(null);
    try {
      const result = await onSaveSource(draftRef.current);
      if (result && result.ok === false) {
        setLocalError(result.error || 'Failed to save source.');
      }
    } catch (err) {
      setLocalError(err instanceof Error ? err.message : String(err));
    } finally {
      setIsSaving(false);
    }
  }, [isSaving, onSaveSource]);

  const handleRevert = useCallback(() => {
    setDraft(sourceCode);
    setLocalError(null);
    lastSyncedSourceRef.current = sourceCode;
    onChangeDraft?.(sourceCode);
  }, [sourceCode, onChangeDraft]);

  const handleTextareaScroll = useCallback(() => {
    if (gutterRef.current && textareaRef.current) {
      gutterRef.current.scrollTop = textareaRef.current.scrollTop;
    }
  }, []);

  const handleKeyDown = useCallback(
    (e: React.KeyboardEvent<HTMLTextAreaElement>) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 's') {
        e.preventDefault();
        void handleSave();
        return;
      }

      if (e.key === 'Tab') {
        e.preventDefault();
        const el = e.currentTarget;
        const start = el.selectionStart;
        const end = el.selectionEnd;
        const next = `${draftRef.current.slice(0, start)}  ${draftRef.current.slice(end)}`;
        handleDraftChange(next);
        requestAnimationFrame(() => {
          if (textareaRef.current) {
            textareaRef.current.selectionStart = start + 2;
            textareaRef.current.selectionEnd = start + 2;
          }
        });
      }
    },
    [handleSave, handleDraftChange]
  );

  const statusBadgeStyle = useMemo<React.CSSProperties>(() => {
    switch (effectiveStatus) {
      case 'CLEAN':
        return {
          backgroundColor: 'var(--vac-accent-green-soft, rgba(48, 209, 88, 0.15))',
          borderColor: 'rgba(48, 209, 88, 0.35)',
          color: 'var(--vac-accent-green, #30D158)',
        };
      case 'DIRTY':
        return {
          backgroundColor: 'var(--vac-accent-amber-soft, rgba(255, 214, 10, 0.16))',
          borderColor: 'rgba(255, 214, 10, 0.38)',
          color: 'var(--vac-accent-amber, #FFD60A)',
        };
      case 'SAVING':
        return {
          backgroundColor: 'var(--vac-accent-blue-soft, rgba(10, 132, 255, 0.16))',
          borderColor: 'rgba(10, 132, 255, 0.42)',
          color: 'var(--vac-accent-blue, #0A84FF)',
        };
      case 'SYNTAX_ERROR':
        return {
          backgroundColor: 'var(--vac-accent-red-soft, rgba(255, 69, 58, 0.16))',
          borderColor: 'rgba(255, 69, 58, 0.45)',
          color: 'var(--vac-accent-red, #FF453A)',
        };
    }
  }, [effectiveStatus]);

  const canSave = !isSaving && (isDirty || astStatus === 'DIRTY' || Boolean(effectiveError));
  const canRevert = !isSaving && (isDirty || Boolean(localError));

  return (
    <section
      data-testid="live-code-editor-panel"
      style={{
        backgroundColor: 'var(--vac-bg-surface, #14161B)',
        color: 'var(--vac-text-primary, #F5F5F7)',
      }}
      className={`flex-1 min-h-0 flex flex-col overflow-hidden text-xs ${className}`.trim()}
    >
      {/* Top Toolbar */}
      <div
        style={{
          backgroundColor: 'var(--vac-bg-elevated, #1C1F26)',
          borderColor: 'var(--vac-border-hairline, rgba(255, 255, 255, 0.08))',
        }}
        className="px-2.5 py-2 border-b flex flex-col gap-1.5 shrink-0"
      >
        <div className="flex items-center justify-between gap-1.5 min-w-0">
          {/* File basename pill */}
          <div
            title={filePath || basename}
            style={{
              backgroundColor: 'var(--vac-bg-surface, #14161B)',
              borderColor: 'var(--vac-border-hairline, rgba(255, 255, 255, 0.08))',
            }}
            className="inline-flex items-center gap-1.5 px-2 py-0.5 rounded-full border min-w-0 max-w-[60%]"
          >
            <Code2
              className="w-3 h-3 shrink-0"
              style={{ color: 'var(--vac-accent-blue, #0A84FF)' }}
            />
            <span className="font-mono text-[10px] text-white/90 truncate">{basename}</span>
          </div>

          {/* Live AST Status Badge */}
          <span
            data-testid="code-editor-status"
            data-status={effectiveStatus}
            title={t.statusHint[effectiveStatus]}
            style={statusBadgeStyle}
            className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full border font-mono text-[9.5px] font-semibold tracking-wide shrink-0"
          >
            {effectiveStatus === 'CLEAN' && <CheckCircle2 className="w-2.5 h-2.5 shrink-0" />}
            {effectiveStatus === 'SAVING' && (
              <RefreshCw className="w-2.5 h-2.5 shrink-0 animate-spin" />
            )}
            {effectiveStatus === 'SYNTAX_ERROR' && (
              <AlertTriangle className="w-2.5 h-2.5 shrink-0" />
            )}
            {effectiveStatus === 'DIRTY' && (
              <span
                className="w-1.5 h-1.5 rounded-full shrink-0"
                style={{ backgroundColor: 'var(--vac-accent-amber, #FFD60A)' }}
              />
            )}
            <span>{effectiveStatus}</span>
          </span>
        </div>

        {/* Action Row: Save & Sync + Revert */}
        <div className="flex items-center justify-between gap-1.5">
          <button
            type="button"
            data-testid="code-editor-save-btn"
            title={t.saveTooltip}
            disabled={!canSave}
            onClick={() => void handleSave()}
            style={
              canSave
                ? {
                    backgroundColor: 'var(--vac-accent-blue, #0A84FF)',
                    borderColor: 'rgba(10, 132, 255, 0.6)',
                    color: '#FFFFFF',
                  }
                : {
                    backgroundColor: 'var(--vac-bg-surface, #14161B)',
                    borderColor: 'var(--vac-border-hairline, rgba(255, 255, 255, 0.08))',
                    color: 'var(--vac-text-muted, #71717A)',
                  }
            }
            className={`flex-1 inline-flex items-center justify-center gap-1.5 px-2.5 py-1 rounded-lg border text-[10.5px] font-semibold transition-opacity ${
              canSave ? 'cursor-pointer hover:opacity-90' : 'cursor-not-allowed opacity-60'
            }`}
          >
            <SaveDiskIcon className="w-3 h-3 shrink-0" />
            <span>{isSaving ? t.saving : t.saveSync}</span>
            <kbd className="hidden sm:inline-block ml-0.5 px-1 py-0 rounded text-[9px] font-mono bg-black/20 text-white/80">
              Ctrl+S
            </kbd>
          </button>

          <button
            type="button"
            data-testid="code-editor-revert-btn"
            title={t.revertTooltip}
            disabled={!canRevert}
            onClick={handleRevert}
            style={{
              backgroundColor: 'var(--vac-bg-surface, #14161B)',
              borderColor: 'var(--vac-border-hairline, rgba(255, 255, 255, 0.08))',
              color: canRevert
                ? 'var(--vac-text-primary, #F5F5F7)'
                : 'var(--vac-text-muted, #71717A)',
            }}
            className={`inline-flex items-center justify-center gap-1 px-2.5 py-1 rounded-lg border text-[10.5px] font-medium transition-colors ${
              canRevert
                ? 'cursor-pointer hover:bg-white/10'
                : 'cursor-not-allowed opacity-55'
            }`}
          >
            <RotateCcw className="w-3 h-3 shrink-0" />
            <span>{t.revert}</span>
          </button>
        </div>
      </div>

      {/* Inline Syntax Error Banner */}
      {effectiveError && (
        <div
          data-testid="code-editor-error"
          role="alert"
          style={{
            backgroundColor: 'var(--vac-accent-red-soft, rgba(255, 69, 58, 0.16))',
            borderColor: 'rgba(255, 69, 58, 0.42)',
            color: '#FFD3D0',
          }}
          className="mx-2.5 mt-2 p-2 rounded-lg border flex items-start gap-2 shrink-0 select-text"
        >
          <AlertTriangle
            className="w-3.5 h-3.5 shrink-0 mt-0.5"
            style={{ color: 'var(--vac-accent-red, #FF453A)' }}
          />
          <div className="min-w-0 flex-1 space-y-0.5">
            <div
              className="text-[10px] font-semibold"
              style={{ color: 'var(--vac-accent-red, #FF453A)' }}
            >
              {t.errorTitle}
            </div>
            <pre className="text-[10px] font-mono leading-snug whitespace-pre-wrap break-words m-0 text-white/90">
              {effectiveError}
            </pre>
          </div>
        </div>
      )}

      {/* Line-Numbered Monospace Editable Code Surface */}
      <div
        style={{
          backgroundColor: 'var(--vac-bg-canvas, #0D0E11)',
          borderColor: 'var(--vac-border-hairline, rgba(255, 255, 255, 0.08))',
        }}
        className="flex-1 min-h-0 m-2.5 rounded-xl border flex overflow-hidden relative"
      >
        {/* Synchronized Line-Number Gutter */}
        <div
          ref={gutterRef}
          aria-hidden="true"
          style={{
            backgroundColor: 'var(--vac-bg-surface, #14161B)',
            borderColor: 'var(--vac-border-hairline, rgba(255, 255, 255, 0.08))',
            color: 'var(--vac-text-muted, #71717A)',
            fontFamily: 'var(--vac-font-mono)',
          }}
          className="w-10 py-2.5 pr-2 pl-1.5 border-r text-right text-[11px] leading-[1.55] tabular-nums select-none overflow-hidden shrink-0"
        >
          {lineNumbers.map((num) => (
            <div key={num}>{num}</div>
          ))}
        </div>

        {/* Editable Textarea */}
        <textarea
          ref={textareaRef}
          data-testid="live-code-textarea"
          value={draft}
          onChange={(e) => handleDraftChange(e.target.value)}
          onScroll={handleTextareaScroll}
          onKeyDown={handleKeyDown}
          spellCheck={false}
          autoCapitalize="off"
          autoComplete="off"
          autoCorrect="off"
          wrap="off"
          placeholder={t.placeholder}
          style={{
            backgroundColor: 'transparent',
            color: 'var(--vac-text-primary, #F5F5F7)',
            fontFamily: 'var(--vac-font-mono)',
            caretColor: 'var(--vac-accent-blue, #0A84FF)',
          }}
          className="flex-1 min-w-0 h-full py-2.5 px-2.5 text-[11px] leading-[1.55] resize-none outline-none border-0 overflow-auto whitespace-pre select-text placeholder:text-white/25"
        />
      </div>

      {/* Footer Legend: @vac:managed (MDZ) vs OPAQUE_USER_CODE */}
      <div
        style={{
          backgroundColor: 'var(--vac-bg-elevated, #1C1F26)',
          borderColor: 'var(--vac-border-hairline, rgba(255, 255, 255, 0.08))',
        }}
        className="px-2.5 py-1.5 border-t flex items-center justify-between gap-2 text-[9.5px] font-mono tabular-nums shrink-0"
      >
        <div className="flex items-center gap-2.5 min-w-0 flex-wrap">
          <span className="inline-flex items-center gap-1 text-white/75">
            <span
              className="w-1.5 h-1.5 rounded-full shrink-0"
              style={{ backgroundColor: 'var(--vac-accent-green, #30D158)' }}
            />
            <span className="truncate">{t.mdzLabel}:</span>
            <strong style={{ color: 'var(--vac-accent-green, #30D158)' }}>
              {stats.managedLines}
            </strong>
          </span>

          <span className="inline-flex items-center gap-1 text-white/75">
            <Lock
              className="w-2.5 h-2.5 shrink-0"
              style={{ color: 'var(--vac-accent-amber, #FFD60A)' }}
            />
            <span className="truncate">{t.opaqueLabel}:</span>
            <strong style={{ color: 'var(--vac-accent-amber, #FFD60A)' }}>
              {stats.opaqueLines}
            </strong>
          </span>
        </div>

        <span
          className="shrink-0"
          style={{ color: 'var(--vac-text-muted, #71717A)' }}
        >
          {t.totalLines} {stats.totalLines} {t.linesUnit}
        </span>
      </div>
    </section>
  );
};

export default LiveCodeEditorPanel;
