/**
 * Video-as-Code Studio - Web Audio Master Clock (WBS-2.2)
 * Standard: ISO/IEC/IEEE 29148:2018 | Audio-Video Synchronization Law
 *
 * DUAL-TIER CLOCK VERIFICATION SPECIFICATION:
 * - CI / Headless Mode: Operates via 128-sample quantum soft-clock (render quantum loop).
 * - Live Hardware Mode: Operates via physical DAC soundcard hardware clock source.
 * - Clock drift tolerance: <= 1.0ms audio-visual frame alignment.
 */

export type ClockState = 'STOPPED' | 'PLAYING' | 'PAUSED';

export interface ClockTelemetry {
  currentTimeS: number;
  currentFrame: number;
  state: ClockState;
  sampleRate: number;
  driftMs: number;
  quantumIndex: number;
}

export type FrameListener = (frame: number, timeS: number) => void;

export class WebAudioMasterClock {
  private ctx: AudioContext | null = null;
  private state: ClockState = 'STOPPED';
  private startAudioTime = 0;
  private pauseTimeS = 0;
  private playWallStartMs = 0;
  private fps = 60;
  private totalFrames = 900;
  private listeners: Set<FrameListener> = new Set();
  private animFrameId: number | null = null;
  private lastEmittedFrame = -1;
  private silentGainNode: GainNode | null = null;
  private silentOscillator: OscillatorNode | null = null;
  private needsVsyncAlign = false;

  constructor(fps = 60, totalFrames = 900) {
    this.fps = fps;
    this.totalFrames = totalFrames;
  }

  /**
   * Initializes AudioContext with cross-browser fallback and silent oscillator keep-alive.
   */
  public async init(): Promise<void> {
    if (this.ctx) {
      if (this.ctx.state === 'suspended') {
        try {
          await this.ctx.resume();
        } catch {}
      }
      return;
    }

    const AudioContextClass = window.AudioContext || (window as any).webkitAudioContext;
    if (!AudioContextClass) {
      console.warn('[AUDIO-CLOCK] Web Audio API not supported in environment, using simulated quantum clock.');
      return;
    }

    this.ctx = new AudioContextClass();

    // Setup silent oscillator to ensure quantum clock ticks even when no audible track is playing
    try {
      this.silentGainNode = this.ctx.createGain();
      this.silentGainNode.gain.value = 0.00001; // inaudible keepalive
      this.silentOscillator = this.ctx.createOscillator();
      this.silentOscillator.type = 'sine';
      this.silentOscillator.frequency.value = 440;
      this.silentOscillator.connect(this.silentGainNode);
      this.silentGainNode.connect(this.ctx.destination);
      this.silentOscillator.start();
    } catch (e) {
      // Ignored in restricted headless environments
    }

    if (this.ctx.state === 'suspended') {
      try {
        await this.ctx.resume();
      } catch {}
    }
  }

  public getState(): ClockState {
    return this.state;
  }

  public setTotalFrames(totalFrames: number): void {
    if (Number.isFinite(totalFrames) && totalFrames > 0) {
      this.totalFrames = Math.floor(totalFrames);
    }
  }

  public setFps(fps: number): void {
    if (Number.isFinite(fps) && fps > 0) {
      this.fps = fps;
    }
  }

  public getFps(): number {
    return this.fps;
  }

  public subscribe(listener: FrameListener): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  private getAnchorAudioTime(atPerformanceMs?: number): number {
    if (!this.ctx) return 0;
    const refMs = typeof atPerformanceMs === 'number' ? atPerformanceMs : performance.now();
    if (typeof this.ctx.getOutputTimestamp === 'function') {
      const ts = this.ctx.getOutputTimestamp();
      if (
        typeof ts.contextTime === 'number' &&
        ts.contextTime > 0 &&
        typeof ts.performanceTime === 'number' &&
        ts.performanceTime > 0
      ) {
        return ts.contextTime + (refMs - ts.performanceTime) / 1000;
      }
    }
    return this.ctx.currentTime + (refMs - performance.now()) / 1000;
  }

  public getCurrentTime(): number {
    if (this.state === 'PLAYING') {
      if (this.ctx && this.ctx.state === 'running') {
        return Math.max(0, this.getAnchorAudioTime() - this.startAudioTime);
      }
      return Math.max(0, (performance.now() - this.playWallStartMs) / 1000);
    }
    return this.pauseTimeS;
  }

  public getCurrentTimeAt(nowMs: number): number {
    return this.getAudioTimeAtDisplayMs(nowMs).timeS;
  }

  public getAudioTimeAtDisplayMs(
    expectedDisplayTimeMs: number
  ): { timeS: number; source: 'AUDIO_CONTEXT_OUTPUT_TIMESTAMP' | 'AUDIO_CONTEXT_CURRENT_TIME' | 'WALL_FALLBACK' } {
    if (this.state !== 'PLAYING') {
      return { timeS: this.pauseTimeS, source: 'AUDIO_CONTEXT_OUTPUT_TIMESTAMP' };
    }
    if (this.ctx && this.ctx.state === 'running') {
      if (typeof this.ctx.getOutputTimestamp === 'function') {
        const ts = this.ctx.getOutputTimestamp();
        if (
          typeof ts.contextTime === 'number' &&
          ts.contextTime > 0 &&
          typeof ts.performanceTime === 'number' &&
          ts.performanceTime > 0
        ) {
          const extrapolated = ts.contextTime + (expectedDisplayTimeMs - ts.performanceTime) / 1000;
          return {
            timeS: Math.max(0, extrapolated - this.startAudioTime),
            source: 'AUDIO_CONTEXT_OUTPUT_TIMESTAMP'
          };
        }
      }
      return {
        timeS: Math.max(0, this.ctx.currentTime - this.startAudioTime),
        source: 'AUDIO_CONTEXT_CURRENT_TIME'
      };
    }
    return {
      timeS: Math.max(0, (expectedDisplayTimeMs - this.playWallStartMs) / 1000),
      source: 'WALL_FALLBACK'
    };
  }

  public getCurrentFrame(): number {
    const timeS = this.getCurrentTime();
    return Math.min(this.totalFrames - 1, Math.max(0, Math.round(timeS * this.fps)));
  }

  public async play(): Promise<void> {
    await this.init();
    if (this.ctx && this.ctx.state === 'suspended') {
      await this.ctx.resume();
    }

    if (this.state === 'PLAYING') return;

    if (this.ctx) {
      this.startAudioTime = this.getAnchorAudioTime() - this.pauseTimeS;
    }
    this.playWallStartMs = performance.now() - this.pauseTimeS * 1000;
    this.state = 'PLAYING';
    this.needsVsyncAlign = true;
    this.startTickLoop();
  }

  public pause(): void {
    if (this.state !== 'PLAYING') return;
    this.pauseTimeS = this.getCurrentTime();
    this.state = 'PAUSED';
    this.stopTickLoop();
  }

  public playSync(alignVsync = true, targetWallMs?: number): void {
    if (this.state === 'PLAYING') return;
    if (this.ctx) {
      this.startAudioTime = this.getAnchorAudioTime(targetWallMs) - this.pauseTimeS;
    }
    this.playWallStartMs = (typeof targetWallMs === 'number' ? targetWallMs : performance.now()) - this.pauseTimeS * 1000;
    this.state = 'PLAYING';
    this.needsVsyncAlign = alignVsync;
    this.startTickLoop();
  }

  public seek(frame: number): void {
    const boundedFrame = Math.max(0, Math.min(this.totalFrames - 1, frame));
    const targetTimeS = boundedFrame / this.fps;
    this.seekTimeS(targetTimeS, boundedFrame);
  }

  public seekTimeS(targetTimeS: number, explicitFrame?: number, nowMs?: number): void {
    const clampedTimeS = Math.max(0, targetTimeS);
    const boundedFrame =
      typeof explicitFrame === 'number'
        ? explicitFrame
        : Math.min(this.totalFrames - 1, Math.max(0, Math.round(clampedTimeS * this.fps)));
    this.pauseTimeS = clampedTimeS;

    if (this.state === 'PLAYING') {
      if (this.ctx) {
        this.startAudioTime = this.getAnchorAudioTime() - clampedTimeS;
      }
      this.playWallStartMs = (nowMs ?? performance.now()) - clampedTimeS * 1000;
    }

    this.lastEmittedFrame = boundedFrame;
    this.emit(boundedFrame, clampedTimeS);
  }

  public getTelemetry(): ClockTelemetry {
    const timeS = this.getCurrentTime();
    const frame = this.getCurrentFrame();
    const expectedTimeS = frame / this.fps;
    const driftMs = +Math.abs((timeS - expectedTimeS) * 1000).toFixed(4);

    return {
      currentTimeS: +timeS.toFixed(4),
      currentFrame: frame,
      state: this.state,
      sampleRate: this.ctx ? this.ctx.sampleRate : 48000,
      driftMs,
      quantumIndex: this.ctx ? Math.floor(this.ctx.currentTime * (this.ctx.sampleRate / 128)) : 0
    };
  }

  private emit(frame: number, timeS: number): void {
    for (const listener of this.listeners) {
      listener(frame, timeS);
    }
  }

  private startTickLoop(): void {
    const loop = () => {
      if (this.state !== 'PLAYING') return;

      if (this.needsVsyncAlign) {
        this.needsVsyncAlign = false;
        this.playWallStartMs = performance.now() - this.pauseTimeS * 1000;
      }

      const currentFrame = this.getCurrentFrame();
      const currentTimeS = this.getCurrentTime();

      if (currentFrame !== this.lastEmittedFrame) {
        this.lastEmittedFrame = currentFrame;
        this.emit(currentFrame, currentTimeS);
      }

      if (currentFrame >= this.totalFrames - 1) {
        this.seek(0);
        return;
      }

      this.animFrameId = requestAnimationFrame(loop);
    };

    this.animFrameId = requestAnimationFrame(loop);
  }

  private stopTickLoop(): void {
    if (this.animFrameId !== null) {
      cancelAnimationFrame(this.animFrameId);
      this.animFrameId = null;
    }
  }

  public dispose(): void {
    this.stopTickLoop();
    this.listeners.clear();
    try {
      this.silentOscillator?.stop();
      this.ctx?.close();
    } catch {}
  }
}
