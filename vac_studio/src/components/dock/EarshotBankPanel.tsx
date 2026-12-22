import React, { useState, useRef, useEffect, useCallback } from 'react';
import { Music, Play, Pause, Volume2, CheckCircle2, AlertTriangle } from '../icons';
import { synthesizePhysicalSfx, type ScheduledEarshotCue } from '../../audio/earshotMixer';
import type { EarshotTelemetryMetrics } from '../../hooks/useStudioTelemetry';

export interface EarshotBankPanelProps {
  earshotMetrics: EarshotTelemetryMetrics;
  currentFrame?: number;
  onSelectCueFrame?: (frame: number) => void;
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

export const EarshotBankPanel: React.FC<EarshotBankPanelProps> = ({
  earshotMetrics,
  currentFrame,
  onSelectCueFrame,
  className = '',
}) => {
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

  const ensureAudioContext = useCallback(async (sampleRate: number): Promise<AudioContext | null> => {
    const AudioCtx = getAudioContextConstructor();
    if (!AudioCtx) {
      setAudioError('Web Audio API unavailable in this environment');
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
  }, []);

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
        setAudioError(err instanceof Error ? err.message : 'Audio playback failed');
        setIsAuditioning(false);
        setActiveCueId(null);
      }
    },
    [ensureAudioContext, stopPlayback]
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

  return (
    <div
      data-testid="earshot-bank-panel"
      className={`space-y-2.5 text-xs ${className}`.trim()}
    >
      {/* Header + Audition Mix CTA */}
      <div className="flex items-center justify-between gap-2">
        <div className="flex items-center space-x-1.5 min-w-0">
          <Volume2 className="w-3.5 h-3.5 text-blue-400 shrink-0" />
          <span className="text-[11px] font-semibold uppercase tracking-wider text-slate-300 truncate">
            Earshot 0.4 Bank
          </span>
        </div>
        <button
          type="button"
          data-testid="earshot-audition-btn"
          onClick={handleAuditionMix}
          className={`flex items-center space-x-1 px-2 py-1 rounded font-mono text-[10px] font-semibold border transition-colors cursor-pointer shrink-0 ${
            isAuditioning && activeCueId === null
              ? 'bg-amber-600/90 hover:bg-amber-500 text-white border-amber-500'
              : 'bg-blue-600 hover:bg-blue-500 text-white border-blue-500'
          }`}
        >
          {isAuditioning && activeCueId === null ? (
            <>
              <Pause className="w-3 h-3" />
              <span>Stop Mix</span>
            </>
          ) : (
            <>
              <Play className="w-3 h-3" />
              <span>Audition Mix</span>
            </>
          )}
        </button>
      </div>

      {audioError && (
        <div className="px-2 py-1 rounded bg-rose-950/50 border border-rose-800/70 text-[10px] font-mono text-rose-300">
          {audioError}
        </div>
      )}

      {/* Real BS.1770-4 / J-Cut / Stop-Down Notch / HB19 Telemetry Grid */}
      <div className="grid grid-cols-2 gap-1.5 font-mono text-[10px]">
        <div
          data-testid="earshot-lufs-value"
          className="p-2 rounded bg-[#181b23] border border-[#232733]"
        >
          <div className="text-slate-500">BS.1770-4 Int</div>
          <div className="text-emerald-400 font-bold mt-0.5">{lufsText}</div>
          <div className="text-[9px] text-slate-500">
            Target {earshotMetrics.targetLufs.toFixed(1)} LUFS
          </div>
        </div>

        <div
          data-testid="earshot-jcut-value"
          className="p-2 rounded bg-[#181b23] border border-[#232733]"
        >
          <div className="text-slate-500">J-Cut Lead</div>
          <div className="text-blue-400 font-bold mt-0.5">{jCutText}</div>
          <div className="text-[9px] text-slate-500">Psychoacoustic bias</div>
        </div>

        <div
          data-testid="earshot-notch-value"
          className="p-2 rounded bg-[#181b23] border border-[#232733]"
        >
          <div className="text-slate-500">Stop-Down Notch</div>
          <div className="text-cyan-400 font-bold mt-0.5">{notchText}</div>
          <div className="text-[9px] text-slate-500">
            {earshotMetrics.primaryJCutCue
              ? `F${earshotMetrics.primaryJCutCue.notchStartFrame}→F${earshotMetrics.primaryJCutCue.notchEndFrame}`
              : 'Local pocket'}
          </div>
        </div>

        <div
          data-testid="earshot-hb19-status"
          data-violated={earshotMetrics.hb19Violated ? 'true' : 'false'}
          className={`p-2 rounded border ${
            earshotMetrics.hb19Violated
              ? 'bg-rose-950/30 border-rose-700/70'
              : 'bg-[#181b23] border-[#232733]'
          }`}
        >
          <div className="text-slate-500">HB19 Pumping</div>
          <div className="flex items-center space-x-1 mt-0.5">
            {earshotMetrics.hb19Violated ? (
              <AlertTriangle className="w-3 h-3 text-rose-400 shrink-0" />
            ) : (
              <CheckCircle2 className="w-3 h-3 text-emerald-400 shrink-0" />
            )}
            <span
              className={
                earshotMetrics.hb19Violated
                  ? 'text-rose-400 font-bold'
                  : 'text-emerald-400 font-bold'
              }
            >
              {earshotMetrics.hb19Violated ? 'BLOCKER' : 'CLEAR'}
            </span>
          </div>
          <div className="text-[9px] text-slate-500">
            Δ {earshotMetrics.pumpingAnalysis.maxAbsDeviationDb.toFixed(2)} dB
          </div>
        </div>
      </div>

      {/* Scheduled Cues List */}
      <div className="space-y-1.5">
        <div className="flex items-center justify-between text-[10px] font-semibold uppercase tracking-wider text-slate-500">
          <span>Scheduled Cues ({earshotMetrics.scheduledCues.length})</span>
          <span className="font-mono">
            {earshotMetrics.mixResult.sampleRate / 1000}kHz · {earshotMetrics.mixResult.durationSeconds.toFixed(1)}s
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
              className={`w-full text-left p-2 rounded border flex items-center justify-between transition-colors cursor-pointer ${
                isCueActive
                  ? 'bg-blue-950/35 border-blue-500/60'
                  : 'bg-[#181b23] border-[#232733] hover:border-slate-600'
              }`}
            >
              <div className="flex items-center space-x-2 min-w-0">
                <Music className="w-3.5 h-3.5 text-blue-400 shrink-0" />
                <div className="min-w-0">
                  <div className="text-slate-200 truncate text-[11px]">{cue.soundId}</div>
                  <div className="text-[9px] font-mono text-slate-500">
                    {cue.kind} · F{cue.actualOnsetFrame} ({offsetSign}
                    {Math.round(cue.appliedOffsetMs)}ms)
                  </div>
                </div>
              </div>
              <span className="text-[10px] font-mono text-cyan-400 shrink-0 ml-2">
                -{cue.stopDownDepthDb.toFixed(1)} dB
              </span>
            </button>
          );
        })}
      </div>
    </div>
  );
};
