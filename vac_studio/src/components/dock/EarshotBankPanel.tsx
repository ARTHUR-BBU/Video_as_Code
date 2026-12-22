import React, { useState, useRef, useEffect, useCallback } from 'react';
import { Music, Play, Pause, Volume2, CheckCircle2, AlertTriangle } from '../icons';
import { synthesizePhysicalSfx, type ScheduledEarshotCue } from '../../audio/earshotMixer';
import type { EarshotTelemetryMetrics } from '../../hooks/useStudioTelemetry';

export type EarshotLocale = 'zh' | 'en';

export interface EarshotBankPanelProps {
  earshotMetrics: EarshotTelemetryMetrics;
  currentFrame?: number;
  onSelectCueFrame?: (frame: number) => void;
  locale?: EarshotLocale;
  className?: string;
}

function getAudioContextConstructor(): typeof AudioContext | null {
  if (typeof window === 'undefined') return null;
  const g = globalThis as unknown as {
    AudioContext?: typeof AudioContext;
    webkitAudioContext?: typeof AudioContext;
  };
  return g.AudioContext ?? g.webkitAudioContext ?? null;
}

const COPY = {
  zh: {
    bankTitle: 'Earshot 0.4 物理音效库',
    stopMix: '停止试听',
    auditionMix: '试听混音',
    lufsLabel: 'BS.1770-4 响度',
    targetPrefix: '目标',
    jCutLabel: 'J-Cut 抢拍偏置',
    jCutSub: '心理声学提前量',
    notchLabel: '瞬态下潜避让',
    localPocket: '局部避让窗',
    hb19Label: 'HB19 侧链泵浦',
    scheduledCues: '已排期音效事件',
    webAudioUnavailable: '当前环境不支持 Web Audio API',
    playbackFailed: '音频试听失败',
  },
  en: {
    bankTitle: 'Earshot 0.4 Bank',
    stopMix: 'Stop Mix',
    auditionMix: 'Audition Mix',
    lufsLabel: 'BS.1770-4 Int',
    targetPrefix: 'Target',
    jCutLabel: 'J-Cut Lead',
    jCutSub: 'Psychoacoustic bias',
    notchLabel: 'Stop-Down Notch',
    localPocket: 'Local pocket',
    hb19Label: 'HB19 Pumping',
    scheduledCues: 'Scheduled Cues',
    webAudioUnavailable: 'Web Audio API unavailable in this environment',
    playbackFailed: 'Audio playback failed',
  },
} as const;

export const EarshotBankPanel: React.FC<EarshotBankPanelProps> = ({
  earshotMetrics,
  currentFrame,
  onSelectCueFrame,
  locale = 'zh',
  className = '',
}) => {
  const t = COPY[locale];
  const [isAuditioning, setIsAuditioning] = useState(false);
  const [activeCueId, setActiveCueId] = useState<string | null>(null);
  const [audioError, setAudioError] = useState<string | null>(null);

  const audioCtxRef = useRef<AudioContext | null>(null);
  const activeSourceRef = useRef<AudioBufferSourceNode | null>(null);

  const stopPlayback = useCallback(() => {
    if (activeSourceRef.current) {
      try {
        activeSourceRef.current.onended = null;
        activeSourceRef.current.stop();
        activeSourceRef.current.disconnect();
      } catch {
        // Source may already be stopped
      }
      activeSourceRef.current = null;
    }
    setIsAuditioning(false);
    setActiveCueId(null);
  }, []);

  useEffect(() => {
    return () => {
      stopPlayback();
      if (audioCtxRef.current) {
        void audioCtxRef.current.close().catch(() => undefined);
        audioCtxRef.current = null;
      }
    };
  }, [stopPlayback]);

  const ensureAudioContext = useCallback(
    async (sampleRate: number): Promise<AudioContext | null> => {
      const AudioCtx = getAudioContextConstructor();
      if (!AudioCtx) {
        setAudioError(t.webAudioUnavailable);
        return null;
      }
      if (!audioCtxRef.current || audioCtxRef.current.state === 'closed') {
        audioCtxRef.current = new AudioCtx({ sampleRate });
      }
      if (audioCtxRef.current.state === 'suspended') {
        await audioCtxRef.current.resume();
      }
      setAudioError(null);
      return audioCtxRef.current;
    },
    [t.webAudioUnavailable]
  );

  const playPcmBuffer = useCallback(
    async (pcm: Float32Array, sampleRate: number, cueId: string | null) => {
      stopPlayback();
      try {
        const ctx = await ensureAudioContext(sampleRate);
        if (!ctx) return;

        const audioBuffer = ctx.createBuffer(1, pcm.length, sampleRate);
        const channelData = audioBuffer.getChannelData(0);
        channelData.set(pcm);

        const source = ctx.createBufferSource();
        source.buffer = audioBuffer;
        source.connect(ctx.destination);
        source.onended = () => {
          if (activeSourceRef.current === source) {
            activeSourceRef.current = null;
            setIsAuditioning(false);
            setActiveCueId(null);
          }
        };

        activeSourceRef.current = source;
        setIsAuditioning(true);
        setActiveCueId(cueId);
        source.start(0);
      } catch (err) {
        setAudioError(err instanceof Error ? err.message : t.playbackFailed);
        setIsAuditioning(false);
        setActiveCueId(null);
      }
    },
    [ensureAudioContext, stopPlayback, t.playbackFailed]
  );

  const handleAuditionMix = useCallback(() => {
    if (isAuditioning && activeCueId === null) {
      stopPlayback();
      return;
    }
    const { masterMix, sampleRate } = earshotMetrics.mixResult;
    void playPcmBuffer(masterMix, sampleRate, null);
  }, [isAuditioning, activeCueId, stopPlayback, earshotMetrics.mixResult, playPcmBuffer]);

  const handleAuditionCue = useCallback(
    (cue: ScheduledEarshotCue) => {
      if (onSelectCueFrame) {
        onSelectCueFrame(cue.actualOnsetFrame);
      }
      const sfxPcm = synthesizePhysicalSfx(cue.kind, earshotMetrics.mixResult.sampleRate);
      void playPcmBuffer(sfxPcm, earshotMetrics.mixResult.sampleRate, cue.id);
    },
    [earshotMetrics.mixResult.sampleRate, onSelectCueFrame, playPcmBuffer]
  );

  const lufsText = Number.isFinite(earshotMetrics.integratedLufs)
    ? `${earshotMetrics.integratedLufs.toFixed(1)} LUFS`
    : '-∞ LUFS';

  const jCutSign = earshotMetrics.jCutLeadMs > 0 ? '+' : '';
  const jCutText = `${jCutSign}${Math.round(earshotMetrics.jCutLeadMs)} ms · F${earshotMetrics.jCutOnsetFrame}`;
  const notchText = `${earshotMetrics.stopDownNotchDb.toFixed(1)} dB`;

  const cardStyle: React.CSSProperties = {
    backgroundColor: 'var(--vac-bg-elevated, #1C1F26)',
    borderColor: 'var(--vac-border-hairline, rgba(255, 255, 255, 0.08))',
  };

  return (
    <div
      data-testid="earshot-bank-panel"
      className={`space-y-3 text-xs ${className}`.trim()}
    >
      {/* Header + Audition Mix CTA */}
      <div className="flex items-center justify-between gap-2">
        <div className="flex items-center space-x-1.5 min-w-0">
          <Volume2 className="w-3.5 h-3.5 shrink-0" style={{ color: '#0A84FF' }} />
          <span className="text-[11px] font-semibold tracking-tight text-white/90 truncate">
            {t.bankTitle}
          </span>
        </div>
        <button
          type="button"
          data-testid="earshot-audition-btn"
          onClick={handleAuditionMix}
          style={
            isAuditioning && activeCueId === null
              ? {
                  backgroundColor: 'rgba(255, 214, 10, 0.18)',
                  color: '#FFD60A',
                  borderColor: 'rgba(255, 214, 10, 0.42)',
                }
              : {
                  backgroundColor: '#0A84FF',
                  color: '#FFFFFF',
                  borderColor: 'rgba(255, 255, 255, 0.12)',
                }
          }
          className="flex items-center space-x-1.5 px-2.5 py-1 rounded-full font-mono text-[10px] font-semibold border transition-all hover:brightness-110 active:brightness-95 cursor-pointer shrink-0"
        >
          {isAuditioning && activeCueId === null ? (
            <>
              <Pause className="w-3 h-3" />
              <span>{t.stopMix}</span>
            </>
          ) : (
            <>
              <Play className="w-3 h-3" />
              <span>{t.auditionMix}</span>
            </>
          )}
        </button>
      </div>

      {audioError && (
        <div
          style={{
            backgroundColor: 'rgba(255, 69, 58, 0.12)',
            borderColor: 'rgba(255, 69, 58, 0.36)',
            color: '#FF6961',
          }}
          className="px-2.5 py-1.5 rounded-lg border text-[10px] font-mono"
        >
          {audioError}
        </div>
      )}

      {/* Real BS.1770-4 / J-Cut / Stop-Down Notch / HB19 Telemetry Grid */}
      <div className="grid grid-cols-2 gap-2 font-mono tabular-nums text-[10px]">
        <div
          data-testid="earshot-lufs-value"
          style={cardStyle}
          className="p-2.5 rounded-xl border backdrop-blur-md"
        >
          <div className="text-white/45 text-[9px] font-sans">{t.lufsLabel}</div>
          <div style={{ color: '#30D158' }} className="font-bold text-[12px] mt-0.5">
            {lufsText}
          </div>
          <div className="text-[9px] text-white/40 mt-0.5">
            {t.targetPrefix} {earshotMetrics.targetLufs.toFixed(1)} LUFS
          </div>
        </div>

        <div
          data-testid="earshot-jcut-value"
          style={cardStyle}
          className="p-2.5 rounded-xl border backdrop-blur-md"
        >
          <div className="text-white/45 text-[9px] font-sans">{t.jCutLabel}</div>
          <div style={{ color: '#0A84FF' }} className="font-bold text-[12px] mt-0.5">
            {jCutText}
          </div>
          <div className="text-[9px] text-white/40 mt-0.5 font-sans truncate">
            {t.jCutSub}
          </div>
        </div>

        <div
          data-testid="earshot-notch-value"
          style={cardStyle}
          className="p-2.5 rounded-xl border backdrop-blur-md"
        >
          <div className="text-white/45 text-[9px] font-sans">{t.notchLabel}</div>
          <div style={{ color: '#64D2FF' }} className="font-bold text-[12px] mt-0.5">
            {notchText}
          </div>
          <div className="text-[9px] text-white/40 mt-0.5">
            {earshotMetrics.primaryJCutCue
              ? `F${earshotMetrics.primaryJCutCue.notchStartFrame}→F${earshotMetrics.primaryJCutCue.notchEndFrame}`
              : t.localPocket}
          </div>
        </div>

        <div
          data-testid="earshot-hb19-status"
          data-violated={earshotMetrics.hb19Violated ? 'true' : 'false'}
          style={
            earshotMetrics.hb19Violated
              ? {
                  backgroundColor: 'rgba(255, 69, 58, 0.11)',
                  borderColor: 'rgba(255, 69, 58, 0.36)',
                }
              : cardStyle
          }
          className="p-2.5 rounded-xl border backdrop-blur-md"
        >
          <div className="text-white/45 text-[9px] font-sans">{t.hb19Label}</div>
          <div className="flex items-center space-x-1 mt-0.5">
            {earshotMetrics.hb19Violated ? (
              <AlertTriangle className="w-3 h-3 shrink-0" style={{ color: '#FF453A' }} />
            ) : (
              <CheckCircle2 className="w-3 h-3 shrink-0" style={{ color: '#30D158' }} />
            )}
            <span
              style={{ color: earshotMetrics.hb19Violated ? '#FF453A' : '#30D158' }}
              className="font-bold text-[11px]"
            >
              {earshotMetrics.hb19Violated ? 'HB19 BLOCKER' : 'HB19 CLEAR'}
            </span>
          </div>
          <div className="text-[9px] text-white/40 mt-0.5">
            Δ {earshotMetrics.pumpingAnalysis.maxAbsDeviationDb.toFixed(2)} dB
          </div>
        </div>
      </div>

      {/* Scheduled Cues List */}
      <div className="space-y-1.5">
        <div className="flex items-center justify-between text-[10px] font-medium text-white/45">
          <span>
            {t.scheduledCues} ({earshotMetrics.scheduledCues.length})
          </span>
          <span className="font-mono tabular-nums">
            {earshotMetrics.mixResult.sampleRate / 1000}kHz ·{' '}
            {earshotMetrics.mixResult.durationSeconds.toFixed(1)}s
          </span>
        </div>

        {earshotMetrics.scheduledCues.map((cue) => {
          const isCueActive =
            activeCueId === cue.id ||
            (currentFrame !== undefined &&
              currentFrame >= cue.notchStartFrame &&
              currentFrame <= cue.releaseStartFrame);

          const offsetSign = cue.appliedOffsetMs > 0 ? '+' : '';

          return (
            <button
              key={cue.id}
              type="button"
              onClick={() => handleAuditionCue(cue)}
              style={
                isCueActive
                  ? {
                      backgroundColor: 'rgba(10, 132, 255, 0.14)',
                      borderColor: 'rgba(10, 132, 255, 0.45)',
                    }
                  : cardStyle
              }
              className="w-full text-left p-2.5 rounded-xl border flex items-center justify-between transition-colors hover:border-white/20 cursor-pointer"
            >
              <div className="flex items-center space-x-2 min-w-0">
                <Music className="w-3.5 h-3.5 shrink-0" style={{ color: '#0A84FF' }} />
                <div className="min-w-0">
                  <div className="text-white/90 truncate text-[11px] font-medium">
                    {cue.soundId}
                  </div>
                  <div className="text-[9px] font-mono tabular-nums text-white/45">
                    {cue.kind} · F{cue.actualOnsetFrame} ({offsetSign}
                    {Math.round(cue.appliedOffsetMs)}ms)
                  </div>
                </div>
              </div>
              <span
                style={{ color: '#64D2FF' }}
                className="text-[10px] font-mono tabular-nums font-semibold shrink-0 ml-2"
              >
                -{cue.stopDownDepthDb.toFixed(1)} dB
              </span>
            </button>
          );
        })}
      </div>
    </div>
  );
};
