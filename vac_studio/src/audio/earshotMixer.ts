/**
 * Video-as-Code Studio - Earshot 0.4 Psychoacoustic Delay-Bias & Stop-Down Notch Mixer
 * Standard: ISO/IEC/IEEE 29148:2018 | PRD v2.1.0 §0 Glossary & §8.5 TC-EARSHOT-01
 *
 * Pure deterministic PCM/DSP implementation (browser & Node compatible):
 * 1. Psychoacoustic onset bias (`offsetMs`):
 *    - Percussive / cut_hit cues lead picture by -11ms..-60ms (default -33ms -> frame 298 for frame 300 @ 60fps).
 *    - Heavy impact cues trail picture by +30ms..+42ms (default +36ms).
 * 2. Local Stop-Down Notch ducking envelope:
 *    - Smoothly attenuates background music by 6..12 dB (default 9.0 dB) in a local pre-hit pocket
 *      (default 30 frames / 0.50s before triggerFrame: frame 270..300 @ 60fps).
 *    - Releases immediately at triggerFrame + 1 (frame 301) with a click-free raised-cosine recovery.
 *    - Zero global sidechain pumping (HB19): strictly 0.0 dB unity gain outside local notch windows.
 * 3. ITU-R BS.1770-4 K-weighted gated loudness metering & calibration (-14.0 LUFS target).
 */

export type EarshotCueKind = 'cut_hit' | 'impact_heavy' | 'ui_click' | 'whoosh' | 'custom';

export interface EarshotAudioCue {
  id: string;
  soundId: string;
  kind: EarshotCueKind;
  /** Nominal visual hit frame on the timeline (e.g. 300 = 5.00s @ 60fps). */
  triggerFrame: number;
  /**
   * Psychoacoustic onset offset in milliseconds (negative = audio leads picture).
   * Defaults by kind: cut_hit -> -33ms, ui_click -> -15ms, impact_heavy -> +36ms, whoosh -> -20ms.
   */
  offsetMs?: number;
  /** Frames before triggerFrame where the Stop-Down Notch begins (default: 30 frames = 0.50s @ 60fps). */
  stopDownLeadFrames?: number;
  /** Smooth ramp-down duration inside the notch in milliseconds (default: 200ms). */
  stopDownAttackMs?: number;
  /** Stop-Down Notch attenuation depth in positive dB (default: 9.0 dB). */
  stopDownDepthDb?: number;
  /** Frame offset from triggerFrame where release begins (default: +1 -> frame 301). */
  releaseStartFrameOffset?: number;
  /** Smooth raised-cosine recovery duration after release starts in milliseconds (default: 100ms). */
  releaseDurationMs?: number;
  /** Relative gain of the synthesized SFX in dB (default: -2.0 dB). */
  sfxGainDb?: number;
  /** Optional externally supplied PCM buffer for this cue; if omitted, synthesized physically. */
  pcmBuffer?: Float32Array;
}

export interface EarshotMixConfig {
  sampleRate?: number;
  fps?: number;
  durationSeconds?: number;
  targetLufs?: number;
  /** Enable psychoacoustic onset bias (default: true). */
  enablePsychoacousticOffset?: boolean;
  /** Enable local Stop-Down Notch ducking (default: true). */
  enableStopDownNotch?: boolean;
  /** Calibrate master mix to targetLufs using ITU-R BS.1770-4 (default: true). */
  normalizeMasterToTargetLufs?: boolean;
}

export interface ScheduledEarshotCue {
  id: string;
  soundId: string;
  kind: EarshotCueKind;
  nominalTriggerFrame: number;
  nominalTriggerSec: number;
  appliedOffsetMs: number;
  actualOnsetSec: number;
  actualOnsetSample: number;
  actualOnsetFrame: number;
  notchStartFrame: number;
  notchStartSec: number;
  notchEndFrame: number;
  notchEndSec: number;
  releaseStartFrame: number;
  releaseStartSec: number;
  releaseEndSec: number;
  stopDownDepthDb: number;
}

export interface LoudnessReport {
  integratedLufs: number;
  maxMomentaryLufs: number;
  maxShortTermLufs: number;
  samplePeakDbfs: number;
  gatingBlocksTotal: number;
  gatingBlocksRetained: number;
}

export interface EarshotMixResult {
  sampleRate: number;
  fps: number;
  durationSeconds: number;
  bedBaseline: Float32Array;
  bedDucked: Float32Array;
  sfxTrack: Float32Array;
  gainEnvelope: Float32Array;
  masterMix: Float32Array;
  scheduledCues: ScheduledEarshotCue[];
  bedBaselineLoudness: LoudnessReport;
  masterLoudness: LoudnessReport;
  masterCalibrationGainDb: number;
}

export interface CrossCorrelationDelayResult {
  delaySamples: number;
  delayMs: number;
  peakCorrelation: number;
  detectedOnsetSample: number;
  detectedOnsetSec: number;
  detectedOnsetFrame: number;
}

export interface GlobalPumpingAnalysis {
  windowsEvaluated: number;
  maxAbsDeviationDb: number;
  rmsDeviationDb: number;
  coarseMaxAbsDeviationDb: number;
  transientWindowsEvaluated: number;
  transientMaxAbsDeviationDb: number;
  appliedGainOffsetDb: number;
  hasGlobalSidechainPumping: boolean;
}

const DEFAULT_OFFSET_MS: Record<EarshotCueKind, number> = {
  cut_hit: -33.0,
  ui_click: -15.0,
  whoosh: -20.0,
  impact_heavy: 36.0,
  custom: 0.0,
};

export function dbToLinear(db: number): number {
  return Math.pow(10, db / 20);
}

export function linearToDb(linear: number): number {
  if (linear <= 1e-12) return -240.0;
  return 20 * Math.log10(linear);
}

interface BiquadCoeffs {
  b0: number;
  b1: number;
  b2: number;
  a1: number;
  a2: number;
}

/**
 * Exact ITU-R BS.1770-4 K-weighting Stage 1 (pre-filter high-shelf) & Stage 2 (RLB high-pass).
 * At 48 kHz, uses the normative Table 1 & Table 2 coefficients from ITU-R BS.1770-4.
 * For other sample rates, computes exact bilinear transform of the analog prototype.
 */
function getKWeightingCoeffs(sampleRate: number): { stage1: BiquadCoeffs; stage2: BiquadCoeffs } {
  if (Math.abs(sampleRate - 48000) < 1e-6) {
    return {
      stage1: {
        b0: 1.53512485958697,
        b1: -2.69169618940638,
        b2: 1.19839281085285,
        a1: -1.69065929318241,
        a2: 0.73248077421585,
      },
      stage2: {
        b0: 1.0,
        b1: -2.0,
        b2: 1.0,
        a1: -1.99004745483398,
        a2: 0.99007225036621,
      },
    };
  }

  // Stage 1: High-shelf (+3.999843853973347 dB, f0 = 1681.974450955533 Hz, Q = 0.7071752369554196)
  const db = 3.999843853973347;
  const f0 = 1681.974450955533;
  const Q = 0.7071752369554196;
  const K = Math.tan((Math.PI * f0) / sampleRate);
  const Vh = Math.pow(10, db / 20);
  const Vb = Math.pow(Vh, 0.4996667741545416);
  const a0s1 = 1 + K / Q + K * K;
  const stage1: BiquadCoeffs = {
    b0: (Vh + (Vb * K) / Q + K * K) / a0s1,
    b1: (2 * (K * K - Vh)) / a0s1,
    b2: (Vh - (Vb * K) / Q + K * K) / a0s1,
    a1: (2 * (K * K - 1)) / a0s1,
    a2: (1 - K / Q + K * K) / a0s1,
  };

  // Stage 2: RLB High-pass (f0 = 38.13547087602444 Hz, Q = 0.5003270373238773)
  const f0hp = 38.13547087602444;
  const Qhp = 0.5003270373238773;
  const Khp = Math.tan((Math.PI * f0hp) / sampleRate);
  const a0s2 = 1 + Khp / Qhp + Khp * Khp;
  const stage2: BiquadCoeffs = {
    b0: 1.0,
    b1: -2.0,
    b2: 1.0,
    a1: (2 * (Khp * Khp - 1)) / a0s2,
    a2: (1 - Khp / Qhp + Khp * Khp) / a0s2,
  };

  return { stage1, stage2 };
}

function applyBiquad(input: Float32Array, c: BiquadCoeffs): Float32Array {
  const out = new Float32Array(input.length);
  let x1 = 0;
  let x2 = 0;
  let y1 = 0;
  let y2 = 0;
  const { b0, b1, b2, a1, a2 } = c;

  for (let i = 0; i < input.length; i++) {
    const x0 = input[i];
    const y0 = b0 * x0 + b1 * x1 + b2 * x2 - a1 * y1 - a2 * y2;
    out[i] = y0;
    x2 = x1;
    x1 = x0;
    y2 = y1;
    y1 = y0;
  }
  return out;
}

/**
 * Applies ITU-R BS.1770-4 K-weighting filter cascade to a PCM channel.
 */
export function applyKWeightingFilter(pcm: Float32Array, sampleRate: number): Float32Array {
  const { stage1, stage2 } = getKWeightingCoeffs(sampleRate);
  const s1 = applyBiquad(pcm, stage1);
  return applyBiquad(s1, stage2);
}

/**
 * ITU-R BS.1770-4 Integrated, Momentary (400ms), and Short-Term (3s) Loudness meter.
 * Supports mono (Float32Array) or multi-channel (Float32Array[]) buffers.
 */
export function measureItuBs1770Loudness(
  audio: Float32Array | Float32Array[],
  sampleRate: number
): LoudnessReport {
  const channels = Array.isArray(audio) ? audio : [audio];
  if (channels.length === 0 || channels[0].length === 0) {
    return {
      integratedLufs: -Infinity,
      maxMomentaryLufs: -Infinity,
      maxShortTermLufs: -Infinity,
      samplePeakDbfs: -Infinity,
      gatingBlocksTotal: 0,
      gatingBlocksRetained: 0,
    };
  }

  const numSamples = channels[0].length;
  // Channel weights G_i per ITU-R BS.1770-4 (L, R, C = 1.0; LFE = 0.0 in 5.1; Ls, Rs = 1.41)
  const channelWeights = channels.map((_, idx) => {
    if (channels.length === 6) {
      if (idx === 3) return 0.0; // LFE excluded per BS.1770-4
      return idx >= 4 ? 1.41 : 1.0;
    }
    return idx >= 3 ? 1.41 : 1.0;
  });

  let maxAbsPeak = 0;
  const kWeighted: Float32Array[] = channels.map((ch) => {
    for (let i = 0; i < ch.length; i++) {
      const a = Math.abs(ch[i]);
      if (a > maxAbsPeak) maxAbsPeak = a;
    }
    return applyKWeightingFilter(ch, sampleRate);
  });

  const blockSamples = Math.round(0.4 * sampleRate); // 400ms
  const hopSamples = Math.round(0.1 * sampleRate);   // 100ms (75% overlap)
  const shortTermSamples = Math.round(3.0 * sampleRate); // 3.0s

  const blockEnergies: number[] = [];
  const blockLoudnesses: number[] = [];

  if (numSamples < blockSamples) {
    // Fallback for ultra-short buffers (< 400ms)
    let weightedMeanSq = 0;
    for (let c = 0; c < kWeighted.length; c++) {
      let sumSq = 0;
      const ch = kWeighted[c];
      for (let i = 0; i < numSamples; i++) sumSq += ch[i] * ch[i];
      weightedMeanSq += channelWeights[c] * (sumSq / numSamples);
    }
    const lufs = weightedMeanSq > 1e-18 ? -0.691 + 10 * Math.log10(weightedMeanSq) : -Infinity;
    return {
      integratedLufs: lufs,
      maxMomentaryLufs: lufs,
      maxShortTermLufs: lufs,
      samplePeakDbfs: linearToDb(maxAbsPeak),
      gatingBlocksTotal: 1,
      gatingBlocksRetained: lufs > -70.0 ? 1 : 0,
    };
  }

  let maxMomentaryLufs = -Infinity;
  for (let start = 0; start + blockSamples <= numSamples; start += hopSamples) {
    let weightedMeanSq = 0;
    for (let c = 0; c < kWeighted.length; c++) {
      const ch = kWeighted[c];
      let sumSq = 0;
      for (let i = start; i < start + blockSamples; i++) {
        sumSq += ch[i] * ch[i];
      }
      weightedMeanSq += channelWeights[c] * (sumSq / blockSamples);
    }
    const lBlock = weightedMeanSq > 1e-18 ? -0.691 + 10 * Math.log10(weightedMeanSq) : -Infinity;
    blockEnergies.push(weightedMeanSq);
    blockLoudnesses.push(lBlock);
    if (lBlock > maxMomentaryLufs) maxMomentaryLufs = lBlock;
  }

  // Short-term (3s) max loudness
  let maxShortTermLufs = -Infinity;
  if (numSamples >= shortTermSamples) {
    for (let start = 0; start + shortTermSamples <= numSamples; start += hopSamples) {
      let weightedMeanSq = 0;
      for (let c = 0; c < kWeighted.length; c++) {
        const ch = kWeighted[c];
        let sumSq = 0;
        for (let i = start; i < start + shortTermSamples; i++) {
          sumSq += ch[i] * ch[i];
        }
        weightedMeanSq += channelWeights[c] * (sumSq / shortTermSamples);
      }
      const lSt = weightedMeanSq > 1e-18 ? -0.691 + 10 * Math.log10(weightedMeanSq) : -Infinity;
      if (lSt > maxShortTermLufs) maxShortTermLufs = lSt;
    }
  } else {
    maxShortTermLufs = maxMomentaryLufs;
  }

  // Step 1: Absolute gate at Gamma_a = -70.0 LKFS
  const absGateIndices: number[] = [];
  let sumAbsEnergy = 0;
  for (let j = 0; j < blockLoudnesses.length; j++) {
    if (blockLoudnesses[j] > -70.0) {
      absGateIndices.push(j);
      sumAbsEnergy += blockEnergies[j];
    }
  }

  if (absGateIndices.length === 0) {
    return {
      integratedLufs: -Infinity,
      maxMomentaryLufs,
      maxShortTermLufs,
      samplePeakDbfs: linearToDb(maxAbsPeak),
      gatingBlocksTotal: blockLoudnesses.length,
      gatingBlocksRetained: 0,
    };
  }

  const meanAbsEnergy = sumAbsEnergy / absGateIndices.length;
  const relativeThreshold = -0.691 + 10 * Math.log10(meanAbsEnergy) - 10.0;

  // Step 2: Relative gate at Gamma_r = ungated_mean - 10.0 LU
  let sumRelEnergy = 0;
  let retainedCount = 0;
  for (const j of absGateIndices) {
    if (blockLoudnesses[j] > relativeThreshold) {
      sumRelEnergy += blockEnergies[j];
      retainedCount++;
    }
  }

  const integratedLufs =
    retainedCount > 0 && sumRelEnergy > 1e-18
      ? -0.691 + 10 * Math.log10(sumRelEnergy / retainedCount)
      : -Infinity;

  return {
    integratedLufs,
    maxMomentaryLufs,
    maxShortTermLufs,
    samplePeakDbfs: linearToDb(maxAbsPeak),
    gatingBlocksTotal: blockLoudnesses.length,
    gatingBlocksRetained: retainedCount,
  };
}

/**
 * Normalizes a mono PCM buffer to an exact target ITU-R BS.1770-4 integrated loudness (LUFS).
 */
export function normalizeBufferToLufs(
  pcm: Float32Array,
  sampleRate: number,
  targetLufs: number
): { normalized: Float32Array; appliedGainDb: number; loudnessBefore: LoudnessReport; loudnessAfter: LoudnessReport } {
  const loudnessBefore = measureItuBs1770Loudness(pcm, sampleRate);
  if (!Number.isFinite(loudnessBefore.integratedLufs)) {
    return {
      normalized: new Float32Array(pcm),
      appliedGainDb: 0,
      loudnessBefore,
      loudnessAfter: loudnessBefore,
    };
  }

  const appliedGainDb = targetLufs - loudnessBefore.integratedLufs;
  const gainLinear = dbToLinear(appliedGainDb);
  const normalized = new Float32Array(pcm.length);
  for (let i = 0; i < pcm.length; i++) {
    normalized[i] = pcm[i] * gainLinear;
  }
  const loudnessAfter = measureItuBs1770Loudness(normalized, sampleRate);
  return { normalized, appliedGainDb, loudnessBefore, loudnessAfter };
}

/**
 * Deterministic PRNG (Mulberry32) for reproducible noise/turbulence synthesis.
 */
function createMulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/**
 * Synthesizes a stationary, musically rich multi-harmonic background bed (warm chordal pad + subtle air).
 * Calibrated to exact targetLufs (-14.0 LUFS by default) via ITU-R BS.1770-4.
 */
export function synthesizeBackgroundBed(
  durationSeconds: number,
  sampleRate: number,
  targetLufs = -14.0,
  seed = 0x56414301
): Float32Array {
  const totalSamples = Math.round(durationSeconds * sampleRate);
  const raw = new Float32Array(totalSamples);
  const rand = createMulberry32(seed);

  // Warm A-minor / open-fifth harmonic bed with stationary envelope
  const partials: Array<{ freq: number; amp: number; phase: number }> = [
    { freq: 110.0, amp: 0.34, phase: 0.1 },
    { freq: 164.81, amp: 0.24, phase: 0.7 },
    { freq: 220.0, amp: 0.22, phase: 1.3 },
    { freq: 261.63, amp: 0.15, phase: 2.1 },
    { freq: 329.63, amp: 0.14, phase: 0.4 },
    { freq: 440.0, amp: 0.09, phase: 1.8 },
    { freq: 659.25, amp: 0.05, phase: 2.6 },
    { freq: 880.0, amp: 0.03, phase: 0.9 },
  ];

  // Low-pass filtered deterministic pink-ish air bed
  let noiseState = 0;
  const twoPi = 2 * Math.PI;
  for (let i = 0; i < totalSamples; i++) {
    const t = i / sampleRate;
    let s = 0;
    for (let p = 0; p < partials.length; p++) {
      const part = partials[p];
      s += part.amp * Math.sin(twoPi * part.freq * t + part.phase);
    }
    const white = rand() * 2 - 1;
    noiseState = 0.96 * noiseState + 0.04 * white;
    raw[i] = s + 0.04 * noiseState;
  }

  return normalizeBufferToLufs(raw, sampleRate, targetLufs).normalized;
}

/**
 * Physical synthesis for an Earshot 0.4 percussive `cut_hit` (or other cue kinds):
 * Modal resonators + sub-impact pitch drop + contact friction transient.
 * Features a crisp < 1ms onset attack for unambiguous cross-correlation & onset measurement.
 */
export function synthesizePhysicalSfx(
  kind: EarshotCueKind,
  sampleRate: number,
  seed = 0x45415204
): Float32Array {
  const durationSec = kind === 'impact_heavy' ? 0.5 : kind === 'ui_click' ? 0.08 : 0.35;
  const totalSamples = Math.round(durationSec * sampleRate);
  const out = new Float32Array(totalSamples);
  const rand = createMulberry32(seed);
  const twoPi = 2 * Math.PI;

  const modes =
    kind === 'ui_click'
      ? [
          { freq: 1450, amp: 0.45, decay: 0.012 },
          { freq: 3120, amp: 0.35, decay: 0.008 },
        ]
      : kind === 'impact_heavy'
      ? [
          { freq: 92, amp: 0.55, decay: 0.18 },
          { freq: 215, amp: 0.3, decay: 0.14 },
          { freq: 468, amp: 0.18, decay: 0.09 },
          { freq: 980, amp: 0.1, decay: 0.05 },
        ]
      : [
          // cut_hit: crisp bronze/ceramic percussive strike
          { freq: 180, amp: 0.42, decay: 0.09 },
          { freq: 312, amp: 0.28, decay: 0.075 },
          { freq: 587, amp: 0.22, decay: 0.055 },
          { freq: 1140, amp: 0.16, decay: 0.035 },
          { freq: 2310, amp: 0.11, decay: 0.018 },
        ];

  let subPhase = 0;
  let peak = 0;
  for (let i = 0; i < totalSamples; i++) {
    const t = i / sampleRate;
    // Ultra-fast physical contact attack (0.4ms) to avoid pre-ringing while keeping sharp onset
    const attack = t < 0.0004 ? t / 0.0004 : 1.0;

    // Pitch-dropping sub body (150 Hz -> 48 Hz)
    const subFreq = 48 + 102 * Math.exp(-t / 0.035);
    subPhase += (twoPi * subFreq) / sampleRate;
    const subEnv = Math.exp(-t / (kind === 'ui_click' ? 0.015 : 0.11));
    const subBody = (kind === 'ui_click' ? 0.15 : 0.55) * subEnv * Math.sin(subPhase);

    // Modal resonance bank
    let modalSum = 0;
    for (let m = 0; m < modes.length; m++) {
      const mode = modes[m];
      modalSum += mode.amp * Math.exp(-t / mode.decay) * Math.sin(twoPi * mode.freq * t);
    }

    // Contact friction / air burst transient (decays in ~8ms)
    const transient = 0.48 * Math.exp(-t / 0.006) * (rand() * 2 - 1);

    const sample = attack * (subBody + modalSum + transient);
    out[i] = sample;
    const abs = Math.abs(sample);
    if (abs > peak) peak = abs;
  }

  // Peak normalize SFX to 0.85 (-1.4 dBFS)
  if (peak > 1e-9) {
    const scale = 0.85 / peak;
    for (let i = 0; i < totalSamples; i++) out[i] *= scale;
  }
  return out;
}

/**
 * Builds the per-sample linear gain envelope for the background bed.
 * - Unity (1.0 = 0.0 dB) everywhere outside local Stop-Down Notch windows (zero global sidechain pumping).
 * - Smooth raised-cosine ramp-down starting at `notchStartFrame` (e.g. frame 270 = 4.50s) to `-depthDb` (e.g. -9.0 dB),
 *   holding the full Stop-Down pocket through `triggerFrame` (frame 300 = 5.00s).
 * - Immediate release at `releaseStartFrame` (frame 301 = 5.0167s) with smooth raised-cosine recovery to 1.0.
 */
export function buildStopDownGainEnvelope(
  totalSamples: number,
  sampleRate: number,
  fps: number,
  cues: EarshotAudioCue[],
  enableStopDownNotch: boolean
): { gainEnvelope: Float32Array; scheduledWindows: Array<{ startFrame: number; endFrame: number; releaseStartFrame: number; releaseEndSec: number; depthDb: number }> } {
  const gainEnvelope = new Float32Array(totalSamples);
  gainEnvelope.fill(1.0);

  const scheduledWindows: Array<{
    startFrame: number;
    endFrame: number;
    releaseStartFrame: number;
    releaseEndSec: number;
    depthDb: number;
  }> = [];

  for (const cue of cues) {
    const leadFrames = cue.stopDownLeadFrames ?? 30; // 0.50s @ 60fps
    const depthDb = cue.stopDownDepthDb ?? 9.0;
    const attackMs = cue.stopDownAttackMs ?? 200.0;
    const releaseOffsetFrames = cue.releaseStartFrameOffset ?? 1;
    const releaseDurationMs = cue.releaseDurationMs ?? 100.0;

    const startFrame = Math.max(0, cue.triggerFrame - leadFrames);
    const endFrame = cue.triggerFrame;
    const releaseStartFrame = cue.triggerFrame + releaseOffsetFrames;

    const startSec = startFrame / fps;
    const releaseStartSec = releaseStartFrame / fps;
    const releaseEndSec = releaseStartSec + releaseDurationMs / 1000;

    scheduledWindows.push({
      startFrame,
      endFrame,
      releaseStartFrame,
      releaseEndSec,
      depthDb: enableStopDownNotch ? depthDb : 0.0,
    });

    if (!enableStopDownNotch || depthDb <= 0) {
      continue;
    }

    const startSample = Math.max(0, Math.round(startSec * sampleRate));
    const releaseStartSample = Math.min(totalSamples, Math.round(releaseStartSec * sampleRate));
    const releaseEndSample = Math.min(totalSamples, Math.round(releaseEndSec * sampleRate));
    const attackSamples = Math.min(
      Math.max(1, Math.round((attackMs / 1000) * sampleRate)),
      Math.max(1, releaseStartSample - startSample)
    );
    const releaseSamples = Math.max(1, releaseEndSample - releaseStartSample);

    // Apply per-sample attenuation in dB domain using raised-cosine smooth ramps,
    // taking the deepest (min linear gain) if multiple notches ever overlap.
    for (let i = startSample; i < releaseEndSample && i < totalSamples; i++) {
      let currentDepthDb = 0;
      if (i < startSample + attackSamples) {
        // Smooth raised-cosine fade down: 0 -> depthDb
        const u = (i - startSample) / attackSamples;
        currentDepthDb = depthDb * 0.5 * (1 - Math.cos(Math.PI * u));
      } else if (i < releaseStartSample) {
        // Full Stop-Down Notch hold through triggerFrame (300) up to releaseStartFrame (301)
        currentDepthDb = depthDb;
      } else {
        // Immediate release at frame 301, smooth raised-cosine recovery: depthDb -> 0
        const u = Math.min(1, (i - releaseStartSample) / releaseSamples);
        currentDepthDb = depthDb * 0.5 * (1 + Math.cos(Math.PI * u));
      }

      const g = dbToLinear(-currentDepthDb);
      if (g < gainEnvelope[i]) {
        gainEnvelope[i] = g;
      }
    }
  }

  return { gainEnvelope, scheduledWindows };
}

/**
 * Full Earshot 0.4 Psychoacoustic Mix Pipeline:
 * 1. Normalizes/calibrates background bed to targetLufs (-14.0 LUFS).
 * 2. Generates local Stop-Down Notch gain envelope and applies it to the bed.
 * 3. Places physical SFX cues with psychoacoustic onset bias (`offsetMs`).
 * 4. Sums `bedDucked + sfxTrack` and calibrates master mix to targetLufs (-14.0 LUFS) via ITU-R BS.1770-4.
 */
export function renderEarshotMix(
  cues: EarshotAudioCue[],
  config: EarshotMixConfig = {},
  externalBed?: Float32Array
): EarshotMixResult {
  const sampleRate = config.sampleRate ?? 48000;
  const fps = config.fps ?? 60;
  const durationSeconds = config.durationSeconds ?? 10.0;
  const targetLufs = config.targetLufs ?? -14.0;
  const enablePsychoacousticOffset = config.enablePsychoacousticOffset ?? true;
  const enableStopDownNotch = config.enableStopDownNotch ?? true;
  const normalizeMasterToTargetLufs = config.normalizeMasterToTargetLufs ?? true;

  const totalSamples = Math.round(durationSeconds * sampleRate);

  // 1. Baseline background bed at -14.0 LUFS
  const bedBaseline = externalBed
    ? normalizeBufferToLufs(externalBed, sampleRate, targetLufs).normalized
    : synthesizeBackgroundBed(durationSeconds, sampleRate, targetLufs);
  const bedBaselineLoudness = measureItuBs1770Loudness(bedBaseline, sampleRate);

  // 2. Local Stop-Down Notch envelope & ducked bed
  const { gainEnvelope, scheduledWindows } = buildStopDownGainEnvelope(
    totalSamples,
    sampleRate,
    fps,
    cues,
    enableStopDownNotch
  );

  const bedDucked = new Float32Array(totalSamples);
  for (let i = 0; i < totalSamples; i++) {
    bedDucked[i] = bedBaseline[i] * gainEnvelope[i];
  }

  // 3. Synthesize & place SFX cues with psychoacoustic delay bias
  const sfxTrack = new Float32Array(totalSamples);
  const scheduledCues: ScheduledEarshotCue[] = [];

  for (let idx = 0; idx < cues.length; idx++) {
    const cue = cues[idx];
    const nominalTriggerSec = cue.triggerFrame / fps;
    const requestedOffsetMs = cue.offsetMs ?? DEFAULT_OFFSET_MS[cue.kind] ?? 0.0;
    const appliedOffsetMs = enablePsychoacousticOffset ? requestedOffsetMs : 0.0;
    const actualOnsetSec = Math.max(0, nominalTriggerSec + appliedOffsetMs / 1000);
    const actualOnsetSample = Math.round(actualOnsetSec * sampleRate);
    const actualOnsetFrame = Math.round(actualOnsetSec * fps);

    const sfxPcm = cue.pcmBuffer ?? synthesizePhysicalSfx(cue.kind, sampleRate, 0x45415204 + idx * 97);
    const sfxGainLinear = dbToLinear(cue.sfxGainDb ?? -3.5);

    for (let j = 0; j < sfxPcm.length; j++) {
      const dst = actualOnsetSample + j;
      if (dst >= 0 && dst < totalSamples) {
        sfxTrack[dst] += sfxPcm[j] * sfxGainLinear;
      }
    }

    const win = scheduledWindows[idx];
    scheduledCues.push({
      id: cue.id,
      soundId: cue.soundId,
      kind: cue.kind,
      nominalTriggerFrame: cue.triggerFrame,
      nominalTriggerSec,
      appliedOffsetMs,
      actualOnsetSec,
      actualOnsetSample,
      actualOnsetFrame,
      notchStartFrame: win.startFrame,
      notchStartSec: win.startFrame / fps,
      notchEndFrame: win.endFrame,
      notchEndSec: win.endFrame / fps,
      releaseStartFrame: win.releaseStartFrame,
      releaseStartSec: win.releaseStartFrame / fps,
      releaseEndSec: win.releaseEndSec,
      stopDownDepthDb: win.depthDb,
    });
  }

  // 4. Master sum & ITU-R BS.1770-4 calibration
  const rawMaster = new Float32Array(totalSamples);
  for (let i = 0; i < totalSamples; i++) {
    rawMaster[i] = bedDucked[i] + sfxTrack[i];
  }

  let masterMix: Float32Array = rawMaster;
  let masterCalibrationGainDb = 0.0;
  let masterLoudness: LoudnessReport;

  if (normalizeMasterToTargetLufs) {
    const norm = normalizeBufferToLufs(rawMaster, sampleRate, targetLufs);
    masterMix = norm.normalized;
    masterCalibrationGainDb = norm.appliedGainDb;
    masterLoudness = norm.loudnessAfter;
  } else {
    masterLoudness = measureItuBs1770Loudness(rawMaster, sampleRate);
  }

  return {
    sampleRate,
    fps,
    durationSeconds,
    bedBaseline,
    bedDucked,
    sfxTrack,
    gainEnvelope,
    masterMix,
    scheduledCues,
    bedBaselineLoudness,
    masterLoudness,
    masterCalibrationGainDb,
  };
}

/**
 * Computes true RMS level in dBFS over [startSample, endSample).
 */
export function measureRmsDb(pcm: Float32Array, startSample: number, endSample: number): number {
  const s0 = Math.max(0, Math.floor(startSample));
  const s1 = Math.min(pcm.length, Math.floor(endSample));
  if (s1 <= s0) return -240.0;
  let sumSq = 0;
  for (let i = s0; i < s1; i++) {
    sumSq += pcm[i] * pcm[i];
  }
  const rms = Math.sqrt(sumSq / (s1 - s0));
  return linearToDb(rms);
}

/**
 * Measures real onset delay bias via normalized cross-correlation against the reference SFX template.
 * Searches lags in [-maxLagMs, +maxLagMs] around nominalTriggerSample.
 */
export function measureOnsetDelayByCrossCorrelation(
  signal: Float32Array,
  template: Float32Array,
  nominalTriggerSample: number,
  sampleRate: number,
  fps = 60,
  maxLagMs = 100
): CrossCorrelationDelayResult {
  // Use the first 60ms of the template (the high-energy impact transient + modal attack) for sharp correlation
  const tplLen = Math.min(template.length, Math.round(0.06 * sampleRate));
  let tplEnergy = 0;
  for (let i = 0; i < tplLen; i++) tplEnergy += template[i] * template[i];
  const tplNorm = Math.sqrt(tplEnergy);

  const maxLagSamples = Math.round((maxLagMs / 1000) * sampleRate);
  let bestLag = 0;
  let bestCorr = -Infinity;

  for (let lag = -maxLagSamples; lag <= maxLagSamples; lag++) {
    const start = nominalTriggerSample + lag;
    if (start < 0 || start + tplLen > signal.length) continue;

    let dot = 0;
    let sigEnergy = 0;
    for (let i = 0; i < tplLen; i++) {
      const s = signal[start + i];
      dot += s * template[i];
      sigEnergy += s * s;
    }
    const denom = tplNorm * Math.sqrt(sigEnergy);
    const corr = denom > 1e-12 ? dot / denom : 0;
    if (corr > bestCorr) {
      bestCorr = corr;
      bestLag = lag;
    }
  }

  const detectedOnsetSample = nominalTriggerSample + bestLag;
  const detectedOnsetSec = detectedOnsetSample / sampleRate;
  const delayMs = (bestLag / sampleRate) * 1000;
  const detectedOnsetFrame = Math.round(detectedOnsetSec * fps);

  return {
    delaySamples: bestLag,
    delayMs,
    peakCorrelation: bestCorr,
    detectedOnsetSample,
    detectedOnsetSec,
    detectedOnsetFrame,
  };
}

/**
 * Checks for global sidechain pumping AND short transient dropouts (HB19 violation) by comparing
 * both 100ms coarse RMS windows and 5ms overlapping (2.5ms hop) fine-grained sub-windows of
 * `signal` against `baseline` across all regions outside the excluded local notch/SFX windows.
 *
 * When evaluating `masterMix` (which carries a constant BS.1770 calibration gain offset relative
 * to `bedBaseline`), pass `expectedGainOffsetDb` (e.g. `mix.masterCalibrationGainDb`) so constant
 * scalar calibration gain is compensated while any time-varying pumping or transient dropout is caught.
 */
export function measureGlobalSidechainPumping(
  signal: Float32Array,
  baseline: Float32Array,
  sampleRate: number,
  excludedWindowsSec: Array<{ startSec: number; endSec: number }>,
  pumpingThresholdDb = 0.25,
  expectedGainOffsetDb = 0.0,
  transientWindowMs = 5.0
): GlobalPumpingAnalysis {
  const winSamples = Math.round(0.1 * sampleRate); // 100ms coarse window
  const subWinSamples = Math.max(16, Math.round((transientWindowMs / 1000) * sampleRate)); // 5ms fine window
  const subHopSamples = Math.max(8, Math.floor(subWinSamples / 2)); // 2.5ms hop (50% overlap)
  const totalSamples = Math.min(signal.length, baseline.length);

  let windowsEvaluated = 0;
  let coarseMaxAbsDeviationDb = 0;
  let sumSqDev = 0;

  for (let s0 = 0; s0 + winSamples <= totalSamples; s0 += winSamples) {
    const t0 = s0 / sampleRate;
    const t1 = (s0 + winSamples) / sampleRate;
    const overlapsExcluded = excludedWindowsSec.some((w) => t1 > w.startSec && t0 < w.endSec);
    if (overlapsExcluded) continue;

    const dbSig = measureRmsDb(signal, s0, s0 + winSamples);
    const dbBase = measureRmsDb(baseline, s0, s0 + winSamples);
    if (dbBase <= -60.0) continue;
    const diffDb = Math.abs(dbSig - dbBase - expectedGainOffsetDb);
    if (diffDb > coarseMaxAbsDeviationDb) coarseMaxAbsDeviationDb = diffDb;
    sumSqDev += diffDb * diffDb;
    windowsEvaluated++;
  }

  let transientWindowsEvaluated = 0;
  let transientMaxAbsDeviationDb = 0;
  for (let s0 = 0; s0 + subWinSamples <= totalSamples; s0 += subHopSamples) {
    const t0 = s0 / sampleRate;
    const t1 = (s0 + subWinSamples) / sampleRate;
    const overlapsExcluded = excludedWindowsSec.some((w) => t1 > w.startSec && t0 < w.endSec);
    if (overlapsExcluded) continue;

    const dbSig = measureRmsDb(signal, s0, s0 + subWinSamples);
    const dbBase = measureRmsDb(baseline, s0, s0 + subWinSamples);
    if (dbBase <= -60.0) continue;
    const diffDb = Math.abs(dbSig - dbBase - expectedGainOffsetDb);
    if (diffDb > transientMaxAbsDeviationDb) transientMaxAbsDeviationDb = diffDb;
    transientWindowsEvaluated++;
  }

  const maxAbsDeviationDb = Math.max(coarseMaxAbsDeviationDb, transientMaxAbsDeviationDb);
  const rmsDeviationDb = windowsEvaluated > 0 ? Math.sqrt(sumSqDev / windowsEvaluated) : 0;
  return {
    windowsEvaluated,
    maxAbsDeviationDb,
    rmsDeviationDb,
    coarseMaxAbsDeviationDb,
    transientWindowsEvaluated,
    transientMaxAbsDeviationDb,
    appliedGainOffsetDb: expectedGainOffsetDb,
    hasGlobalSidechainPumping: maxAbsDeviationDb > pumpingThresholdDb,
  };
}
