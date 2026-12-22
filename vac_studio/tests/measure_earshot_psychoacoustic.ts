/**
 * Video-as-Code Studio - Earshot 0.4 Psychoacoustic Engine Verification Suite
 * Standard: ISO/IEC/IEEE 29148:2018 | PRD v2.1.0 §0 Glossary & §8.5 TC-EARSHOT-01
 *
 * SPECIFICATION (TC-EARSHOT-01 验收条款):
 * 1. Given: Frame 300 (5.00s @ 60fps) `cut_hit` cue, background bed at -14.0 LUFS.
 * 2. Psychoacoustic Onset Bias: Real PCM cross-correlation & energy-onset detection prove
 *    SFX actually fires at Frame 298 (-33ms lead, tolerance ±1.0ms).
 * 3. Local Stop-Down Notch: Background bed smoothly attenuates by 9.0 dB (±0.25 dB)
 *    from Frame 270 (4.50s) to Frame 300 (5.00s), monotonically ramping down without clicks.
 * 4. Release & Zero Global Sidechain Pumping (HB19): Immediate release at Frame 301 (5.0167s),
 *    smooth recovery to baseline (0.0 dB ±0.05 dB outside notch), zero global pumping.
 * 5. ITU-R BS.1770-4 Loudness: Master mix calibrated to -14.0 LUFS (±0.25 LU), verified
 *    with an analytical 1 kHz sine calibration reference.
 * 6. Adversarial Negative Controls: 5 fault-injection controls (no offset, no ducking,
 *    wrong ducking depth, HB19 global sidechain pumping, wrong LUFS) MUST ALL be rejected.
 */

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import {
  dbToLinear,
  measureGlobalSidechainPumping,
  measureItuBs1770Loudness,
  measureOnsetDelayByCrossCorrelation,
  measureRmsDb,
  renderEarshotMix,
  synthesizePhysicalSfx,
  type EarshotAudioCue,
  type EarshotMixResult,
} from '../src/audio/earshotMixer.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

export interface EarshotEvaluationReport {
  passed: boolean;
  reasons: string[];
  onsetCrossCorrSfxMs: number;
  onsetCrossCorrMasterMs: number;
  onsetCrossCorrMasterPeak: number;
  onsetDetectedFrame: number;
  onsetEnergyDetectorMs: number;
  preNotchDeltaDb: number;
  rampMonotonicDecrease: boolean;
  rampSubWindowAttenuationsDb: number[];
  notchFloorAttenuationDb: number;
  masterNotchFloorAttenuationDb: number;
  releaseImmediateRiseDb: number;
  postRecoveryDeltaDb: number;
  globalPumpingMaxDevDb: number;
  globalPumpingRmsDevDb: number;
  bedTransientMaxDevDb: number;
  masterPumpingMaxDevDb: number;
  masterTransientMaxDevDb: number;
  hasGlobalSidechainPumping: boolean;
  bedBaselineLufs: number;
  masterIntegratedLufs: number;
  masterSamplePeakDbfs: number;
}

export interface NegativeControlResult {
  id: string;
  description: string;
  rejectedAsExpected: boolean;
  rejectionReasons: string[];
}

export interface EbuTech3341CaseResult {
  caseId: string;
  description: string;
  expectedLufs: number | '-Infinity';
  measuredLufs: number | '-Infinity';
  errorLu: number;
  toleranceLu: number;
  passed: boolean;
}

export interface EarshotPsychoacousticSummary {
  testCaseId: 'TC-EARSHOT-01';
  standard: 'ISO/IEC/IEEE 29148:2018 (PRD v2.1.0 §0 & §8.5)';
  evaluatedAt: string;
  workload: {
    sampleRate: number;
    fps: number;
    durationSeconds: number;
    nominalTriggerFrame: number;
    nominalTriggerSec: number;
    expectedOffsetMs: number;
    expectedOnsetFrame: number;
    expectedNotchStartFrame: number;
    expectedNotchEndFrame: number;
    expectedReleaseFrame: number;
    expectedStopDownDepthDb: number;
    targetLufs: number;
  };
  ituBs1770CalibrationCheck: {
    referenceSignal: string;
    expectedLufs: number;
    measuredLufs: number;
    errorLu: number;
    passed: boolean;
    ebuTech3341Cases: EbuTech3341CaseResult[];
  };
  positiveControl: EarshotEvaluationReport;
  negativeControls: NegativeControlResult[];
  allNegativeControlsRejected: boolean;
  verdict: 'PASSED' | 'FAILED';
  failureReason?: string;
}

/**
 * Independent energy-onset detector (does NOT rely on SFX template):
 * Scans [-80ms, +80ms] around nominalTriggerSample with a 2ms sliding RMS window and finds
 * the first sample where energy crosses -20 dB relative to the window's peak RMS.
 */
function detectOnsetMsByEnergy(
  sfxTrack: Float32Array,
  nominalTriggerSample: number,
  sampleRate: number
): number {
  const winSamples = Math.max(1, Math.round(0.002 * sampleRate)); // 2ms
  const searchRadius = Math.round(0.08 * sampleRate); // ±80ms
  const start = Math.max(0, nominalTriggerSample - searchRadius);
  const end = Math.min(sfxTrack.length - winSamples, nominalTriggerSample + searchRadius);

  let peakRms = 0;
  for (let i = start; i <= end; i += 4) {
    let sumSq = 0;
    for (let j = 0; j < winSamples; j++) {
      const v = sfxTrack[i + j];
      sumSq += v * v;
    }
    const rms = Math.sqrt(sumSq / winSamples);
    if (rms > peakRms) peakRms = rms;
  }

  const threshold = peakRms * dbToLinear(-20.0);
  for (let i = start; i <= end; i++) {
    let sumSq = 0;
    for (let j = 0; j < winSamples; j++) {
      const v = sfxTrack[i + j];
      sumSq += v * v;
    }
    const rms = Math.sqrt(sumSq / winSamples);
    if (rms >= threshold) {
      // Report the causal right edge of the sliding window where energy first crosses threshold
      return ((i + winSamples - 1 - nominalTriggerSample) / sampleRate) * 1000;
    }
  }
  return NaN;
}

/**
 * Independent gate evaluator for TC-EARSHOT-01.
 * Operates strictly on the rendered PCM buffers (never trusts scheduledCues metadata).
 */
export function evaluateEarshotMixPcm(
  mix: EarshotMixResult,
  sfxTemplate: Float32Array,
  nominalTriggerFrame = 300,
  expectedOffsetMs = -33.0,
  expectedDepthDb = 9.0,
  targetLufs = -14.0
): EarshotEvaluationReport {
  const { sampleRate, fps, bedBaseline, bedDucked, sfxTrack, masterMix } = mix;
  const nominalTriggerSample = Math.round((nominalTriggerFrame / fps) * sampleRate);
  const reasons: string[] = [];

  // 1. Real cross-correlation onset delay measurement on both isolated SFX and full masterMix
  const ccSfx = measureOnsetDelayByCrossCorrelation(
    sfxTrack,
    sfxTemplate,
    nominalTriggerSample,
    sampleRate,
    fps,
    100
  );
  const ccMaster = measureOnsetDelayByCrossCorrelation(
    masterMix,
    sfxTemplate,
    nominalTriggerSample,
    sampleRate,
    fps,
    100
  );
  const onsetEnergyDetectorMs = detectOnsetMsByEnergy(sfxTrack, nominalTriggerSample, sampleRate);

  if (Math.abs(ccSfx.delayMs - expectedOffsetMs) > 1.0) {
    reasons.push(
      `SFX onset delay mismatch: measured=${ccSfx.delayMs.toFixed(3)}ms, expected=${expectedOffsetMs}ms (±1.0ms)`
    );
  }
  if (Math.abs(ccMaster.delayMs - expectedOffsetMs) > 1.5 || ccMaster.peakCorrelation < 0.75) {
    reasons.push(
      `MasterMix cross-correlation onset failed: delay=${ccMaster.delayMs.toFixed(3)}ms, corr=${ccMaster.peakCorrelation.toFixed(4)}`
    );
  }
  if (ccSfx.detectedOnsetFrame !== 298) {
    reasons.push(`Detected onset frame=${ccSfx.detectedOnsetFrame}, expected=298`);
  }
  if (!Number.isFinite(onsetEnergyDetectorMs) || Math.abs(onsetEnergyDetectorMs - expectedOffsetMs) > 1.5) {
    reasons.push(
      `Independent energy-onset detector mismatch: measured=${onsetEnergyDetectorMs.toFixed(3)}ms, expected=${expectedOffsetMs}ms`
    );
  }

  // 2. Local Stop-Down Notch attenuation measurements (Frame 270 = 4.50s to Frame 300 = 5.00s)
  const s = (sec: number) => Math.round(sec * sampleRate);

  const preNotchDeltaDb =
    measureRmsDb(bedDucked, s(1.0), s(4.4)) - measureRmsDb(bedBaseline, s(1.0), s(4.4));
  if (Math.abs(preNotchDeltaDb) > 0.05) {
    reasons.push(`Pre-notch baseline drifted: ${preNotchDeltaDb.toFixed(4)} dB (expected 0.00 ±0.05 dB)`);
  }

  // Verify smooth monotonic attenuation across 4 consecutive 50ms sub-windows in [4.50s, 4.70s]
  const rampSubWindowAttenuationsDb: number[] = [];
  for (let k = 0; k < 4; k++) {
    const t0 = 4.5 + k * 0.05;
    const t1 = t0 + 0.05;
    const attDb = measureRmsDb(bedBaseline, s(t0), s(t1)) - measureRmsDb(bedDucked, s(t0), s(t1));
    rampSubWindowAttenuationsDb.push(+attDb.toFixed(4));
  }
  const rampMonotonicDecrease =
    rampSubWindowAttenuationsDb[0] > 0.05 &&
    rampSubWindowAttenuationsDb[1] > rampSubWindowAttenuationsDb[0] + 0.5 &&
    rampSubWindowAttenuationsDb[2] > rampSubWindowAttenuationsDb[1] + 0.5 &&
    rampSubWindowAttenuationsDb[3] > rampSubWindowAttenuationsDb[2] + 0.5;
  if (!rampMonotonicDecrease) {
    reasons.push(
      `Stop-Down ramp not smoothly monotonic across [4.50s..4.70s]: [${rampSubWindowAttenuationsDb.join(', ')}] dB`
    );
  }

  // Full Stop-Down Notch floor attenuation in [4.72s, 5.00s] (frames 283..300)
  // Strictly symmetric tolerance: |attenuation - expectedDepthDb| <= 0.25 dB
  const notchFloorAttenuationDb =
    measureRmsDb(bedBaseline, s(4.72), s(5.0)) - measureRmsDb(bedDucked, s(4.72), s(5.0));
  if (Math.abs(notchFloorAttenuationDb - expectedDepthDb) > 0.25) {
    reasons.push(
      `Stop-Down Notch floor attenuation mismatch (bedDucked): measured=${notchFloorAttenuationDb.toFixed(3)} dB, expected=${expectedDepthDb.toFixed(2)} dB (±0.25 dB symmetric)`
    );
  }

  // Also verify Stop-Down Notch floor directly on masterMix in [4.72s, 4.95s] (before SFX onset at 4.967s)
  const masterNotchFloorAttenuationDb =
    measureRmsDb(bedBaseline, s(4.72), s(4.95)) +
    mix.masterCalibrationGainDb -
    measureRmsDb(masterMix, s(4.72), s(4.95));
  if (Math.abs(masterNotchFloorAttenuationDb - expectedDepthDb) > 0.25) {
    reasons.push(
      `Stop-Down Notch floor attenuation mismatch (masterMix): measured=${masterNotchFloorAttenuationDb.toFixed(3)} dB, expected=${expectedDepthDb.toFixed(2)} dB (±0.25 dB symmetric)`
    );
  }

  // 3. Immediate release at Frame 301 (5.0167s) and smooth recovery to baseline
  const releaseImmediateRiseDb =
    measureRmsDb(bedDucked, s(5.02), s(5.07)) - measureRmsDb(bedDucked, s(4.9), s(5.0));
  if (releaseImmediateRiseDb < 1.5) {
    reasons.push(
      `Frame 301 release did not promptly rise: delta=${releaseImmediateRiseDb.toFixed(3)} dB (expected >= 1.5 dB)`
    );
  }

  const postRecoveryDeltaDb =
    measureRmsDb(bedDucked, s(5.2), s(9.0)) - measureRmsDb(bedBaseline, s(5.2), s(9.0));
  if (Math.abs(postRecoveryDeltaDb) > 0.05) {
    reasons.push(
      `Post-recovery baseline did not return to unity: ${postRecoveryDeltaDb.toFixed(4)} dB (expected 0.00 ±0.05 dB)`
    );
  }

  // 4. Zero global sidechain pumping & zero transient dropouts (HB19) on BOTH bedDucked AND masterMix
  const bedPumping = measureGlobalSidechainPumping(
    bedDucked,
    bedBaseline,
    sampleRate,
    [{ startSec: 4.5, endSec: 5.15 }],
    0.25,
    0.0,
    5.0
  );
  if (bedPumping.hasGlobalSidechainPumping) {
    reasons.push(
      `HB19 Global pumping/dropout detected on bedDucked: maxDev=${bedPumping.maxAbsDeviationDb.toFixed(3)} dB (coarse=${bedPumping.coarseMaxAbsDeviationDb.toFixed(3)} dB, 5ms=${bedPumping.transientMaxAbsDeviationDb.toFixed(3)} dB)`
    );
  }

  // Exclude [4.50s, 5.40s] for masterMix to cover the local notch plus full 350ms SFX tail
  const masterPumping = measureGlobalSidechainPumping(
    masterMix,
    bedBaseline,
    sampleRate,
    [{ startSec: 4.5, endSec: 5.4 }],
    0.25,
    mix.masterCalibrationGainDb,
    5.0
  );
  if (masterPumping.hasGlobalSidechainPumping) {
    reasons.push(
      `HB19 Global pumping/dropout detected on masterMix: maxDev=${masterPumping.maxAbsDeviationDb.toFixed(3)} dB (coarse=${masterPumping.coarseMaxAbsDeviationDb.toFixed(3)} dB, 5ms=${masterPumping.transientMaxAbsDeviationDb.toFixed(3)} dB)`
    );
  }

  const combinedMaxDevDb = Math.max(bedPumping.maxAbsDeviationDb, masterPumping.maxAbsDeviationDb);
  const combinedHasPumping =
    bedPumping.hasGlobalSidechainPumping || masterPumping.hasGlobalSidechainPumping;

  // 5. ITU-R BS.1770-4 Integrated Loudness (-14.0 LUFS)
  const bedLufs = measureItuBs1770Loudness(bedBaseline, sampleRate);
  const masterLufs = measureItuBs1770Loudness(masterMix, sampleRate);

  if (Math.abs(bedLufs.integratedLufs - targetLufs) > 0.15) {
    reasons.push(
      `Baseline bed loudness mismatch: ${bedLufs.integratedLufs.toFixed(3)} LUFS (expected ${targetLufs} ±0.15)`
    );
  }
  if (Math.abs(masterLufs.integratedLufs - targetLufs) > 0.25) {
    reasons.push(
      `Master mix loudness mismatch: ${masterLufs.integratedLufs.toFixed(3)} LUFS (expected ${targetLufs} ±0.25)`
    );
  }
  if (masterLufs.samplePeakDbfs >= 0.0) {
    reasons.push(`Master mix clipped: samplePeak=${masterLufs.samplePeakDbfs.toFixed(3)} dBFS`);
  }

  return {
    passed: reasons.length === 0,
    reasons,
    onsetCrossCorrSfxMs: +ccSfx.delayMs.toFixed(4),
    onsetCrossCorrMasterMs: +ccMaster.delayMs.toFixed(4),
    onsetCrossCorrMasterPeak: +ccMaster.peakCorrelation.toFixed(4),
    onsetDetectedFrame: ccSfx.detectedOnsetFrame,
    onsetEnergyDetectorMs: +onsetEnergyDetectorMs.toFixed(4),
    preNotchDeltaDb: +preNotchDeltaDb.toFixed(5),
    rampMonotonicDecrease,
    rampSubWindowAttenuationsDb,
    notchFloorAttenuationDb: +notchFloorAttenuationDb.toFixed(4),
    masterNotchFloorAttenuationDb: +masterNotchFloorAttenuationDb.toFixed(4),
    releaseImmediateRiseDb: +releaseImmediateRiseDb.toFixed(4),
    postRecoveryDeltaDb: +postRecoveryDeltaDb.toFixed(5),
    globalPumpingMaxDevDb: +combinedMaxDevDb.toFixed(5),
    globalPumpingRmsDevDb: +Math.max(bedPumping.rmsDeviationDb, masterPumping.rmsDeviationDb).toFixed(5),
    bedTransientMaxDevDb: +bedPumping.transientMaxAbsDeviationDb.toFixed(5),
    masterPumpingMaxDevDb: +masterPumping.maxAbsDeviationDb.toFixed(5),
    masterTransientMaxDevDb: +masterPumping.transientMaxAbsDeviationDb.toFixed(5),
    hasGlobalSidechainPumping: combinedHasPumping,
    bedBaselineLufs: +bedLufs.integratedLufs.toFixed(4),
    masterIntegratedLufs: +masterLufs.integratedLufs.toFixed(4),
    masterSamplePeakDbfs: +masterLufs.samplePeakDbfs.toFixed(4),
  };
}

/**
 * Generates a piecewise stereo 1000 Hz sine signal for EBU Tech 3341 reference test cases.
 * For a stereo 1000 Hz sine of equal peak amplitude A in L and R, ITU-R BS.1770-4 loudness
 * equals 20*log10(A) LUFS (since K-weighting at 1 kHz cancels -0.691 dB and L+R sum doubles power).
 */
function buildStereoEbuSineSegments(
  segments: Array<{ durationSec: number; lufs: number }>,
  sampleRate: number,
  freqHz = 1000.0
): Float32Array[] {
  const totalSamples = segments.reduce((acc, seg) => acc + Math.round(seg.durationSec * sampleRate), 0);
  const left = new Float32Array(totalSamples);
  const right = new Float32Array(totalSamples);
  const twoPi = 2 * Math.PI;

  let cursor = 0;
  for (const seg of segments) {
    const n = Math.round(seg.durationSec * sampleRate);
    const amp = dbToLinear(seg.lufs);
    for (let i = 0; i < n && cursor < totalSamples; i++, cursor++) {
      const v = amp * Math.sin((twoPi * freqHz * cursor) / sampleRate);
      left[cursor] = v;
      right[cursor] = v;
    }
  }
  return [left, right];
}

/**
 * Analytical calibration check for the ITU-R BS.1770-4 meter using a 997 Hz sine wave
 * plus EBU Tech 3341 Cases 1, 2, 3, 4, 5 and absolute-gate silence verification.
 */
function runItuBs1770CalibrationCheck(sampleRate: number) {
  const durationSec = 4.0;
  const n = Math.round(durationSec * sampleRate);
  const sine = new Float32Array(n);
  const freq = 997.0;
  const twoPi = 2 * Math.PI;
  for (let i = 0; i < n; i++) {
    sine[i] = Math.sin((twoPi * freq * i) / sampleRate);
  }
  const report = measureItuBs1770Loudness(sine, sampleRate);
  const expectedLufs = -3.0103;
  const errorLu = Math.abs(report.integratedLufs - expectedLufs);

  const ebuTech3341Cases: EbuTech3341CaseResult[] = [];

  // EBU Tech 3341 Case 1: 1 kHz stereo sine @ -23.0 LUFS
  const c1Report = measureItuBs1770Loudness(
    buildStereoEbuSineSegments([{ durationSec: 5.0, lufs: -23.0 }], sampleRate),
    sampleRate
  );
  const c1Err = Math.abs(c1Report.integratedLufs - -23.0);
  ebuTech3341Cases.push({
    caseId: 'EBU-3341-CASE-1',
    description: '1 kHz stereo sine @ -23.0 dBFS peak (5s)',
    expectedLufs: -23.0,
    measuredLufs: +c1Report.integratedLufs.toFixed(4),
    errorLu: +c1Err.toFixed(4),
    toleranceLu: 0.1,
    passed: c1Err <= 0.1,
  });

  // EBU Tech 3341 Case 2: 1 kHz stereo sine @ -33.0 LUFS
  const c2Report = measureItuBs1770Loudness(
    buildStereoEbuSineSegments([{ durationSec: 5.0, lufs: -33.0 }], sampleRate),
    sampleRate
  );
  const c2Err = Math.abs(c2Report.integratedLufs - -33.0);
  ebuTech3341Cases.push({
    caseId: 'EBU-3341-CASE-2',
    description: '1 kHz stereo sine @ -33.0 dBFS peak (5s)',
    expectedLufs: -33.0,
    measuredLufs: +c2Report.integratedLufs.toFixed(4),
    errorLu: +c2Err.toFixed(4),
    toleranceLu: 0.1,
    passed: c2Err <= 0.1,
  });

  // EBU Tech 3341 Case 3: Relative gating test (10s @ -36 + 60s @ -23 + 10s @ -36 -> -23.0 LUFS)
  const c3Report = measureItuBs1770Loudness(
    buildStereoEbuSineSegments(
      [
        { durationSec: 10.0, lufs: -36.0 },
        { durationSec: 60.0, lufs: -23.0 },
        { durationSec: 10.0, lufs: -36.0 },
      ],
      sampleRate
    ),
    sampleRate
  );
  const c3Err = Math.abs(c3Report.integratedLufs - -23.0);
  ebuTech3341Cases.push({
    caseId: 'EBU-3341-CASE-3',
    description: 'Relative gate: 10s@-36 + 60s@-23 + 10s@-36 -> -23.0 LUFS',
    expectedLufs: -23.0,
    measuredLufs: +c3Report.integratedLufs.toFixed(4),
    errorLu: +c3Err.toFixed(4),
    toleranceLu: 0.1,
    passed: c3Err <= 0.1,
  });

  // EBU Tech 3341 Case 4: Absolute + Relative gating (10s@-72 + 10s@-36 + 60s@-23 + 10s@-36 + 10s@-72 -> -23.0 LUFS)
  // -72 LUFS blocks are rejected by the -70 LKFS absolute gate; -36 LUFS blocks are rejected by the -10 LU relative gate
  const c4Report = measureItuBs1770Loudness(
    buildStereoEbuSineSegments(
      [
        { durationSec: 10.0, lufs: -72.0 },
        { durationSec: 10.0, lufs: -36.0 },
        { durationSec: 60.0, lufs: -23.0 },
        { durationSec: 10.0, lufs: -36.0 },
        { durationSec: 10.0, lufs: -72.0 },
      ],
      sampleRate
    ),
    sampleRate
  );
  const c4Err = Math.abs(c4Report.integratedLufs - -23.0);
  ebuTech3341Cases.push({
    caseId: 'EBU-3341-CASE-4',
    description: 'Abs+Rel gate: 10s@-72 + 10s@-36 + 60s@-23 + 10s@-36 + 10s@-72 -> -23.0 LUFS',
    expectedLufs: -23.0,
    measuredLufs: +c4Report.integratedLufs.toFixed(4),
    errorLu: +c4Err.toFixed(4),
    toleranceLu: 0.1,
    passed: c4Err <= 0.1,
  });

  // EBU Tech 3341 Case 5: Two-level dynamic mix (20s@-26 + 20s@-20 + 20s@-26 -> -23.0 LUFS)
  // Both -26 and -20 pass the -10 LU relative gate; 10*log10((2*10^-2.6 + 10^-2.0)/3) = -23.003 LUFS
  const c5Report = measureItuBs1770Loudness(
    buildStereoEbuSineSegments(
      [
        { durationSec: 20.0, lufs: -26.0 },
        { durationSec: 20.0, lufs: -20.0 },
        { durationSec: 20.0, lufs: -26.0 },
      ],
      sampleRate
    ),
    sampleRate
  );
  const c5Err = Math.abs(c5Report.integratedLufs - -23.0);
  ebuTech3341Cases.push({
    caseId: 'EBU-3341-CASE-5',
    description: 'Two-level mix: 20s@-26 + 20s@-20 + 20s@-26 -> -23.0 LUFS',
    expectedLufs: -23.0,
    measuredLufs: +c5Report.integratedLufs.toFixed(4),
    errorLu: +c5Err.toFixed(4),
    toleranceLu: 0.1,
    passed: c5Err <= 0.1,
  });

  // Absolute gate floor: below -70 LKFS (-72 LUFS) MUST return -Infinity
  const cAbsReport = measureItuBs1770Loudness(
    buildStereoEbuSineSegments([{ durationSec: 4.0, lufs: -72.0 }], sampleRate),
    sampleRate
  );
  ebuTech3341Cases.push({
    caseId: 'BS1770-ABS-GATE-FLOOR',
    description: '1 kHz stereo sine @ -72.0 LUFS (< -70 LKFS absolute gate -> -Infinity)',
    expectedLufs: '-Infinity',
    measuredLufs: Number.isFinite(cAbsReport.integratedLufs)
      ? +cAbsReport.integratedLufs.toFixed(4)
      : '-Infinity',
    errorLu: 0,
    toleranceLu: 0,
    passed: cAbsReport.integratedLufs === -Infinity && cAbsReport.gatingBlocksRetained === 0,
  });

  const allEbuPassed = ebuTech3341Cases.every((c) => c.passed);
  return {
    referenceSignal: '997 Hz 0 dBFS peak mono sine (4.0s) + EBU Tech 3341 Cases 1/2/3/4/5 & AbsGate',
    expectedLufs,
    measuredLufs: +report.integratedLufs.toFixed(4),
    errorLu: +errorLu.toFixed(4),
    passed: errorLu <= 0.1 && allEbuPassed,
    ebuTech3341Cases,
  };
}

export async function runEarshotPsychoacousticSuite(): Promise<EarshotPsychoacousticSummary> {
  console.log('\n' + '='.repeat(84));
  console.log('M3 GATE: EARSHOT 0.4 PSYCHOACOUSTIC DELAY-BIAS & STOP-DOWN NOTCH (TC-EARSHOT-01)');
  console.log('Criteria: -33ms lead (F298) | 9.0dB Stop-Down F270..300 | F301 release | -14.0 LUFS | 0 HB19');
  console.log('='.repeat(84));

  const SAMPLE_RATE = 48000;
  const FPS = 60;
  const DURATION_SEC = 10.0;
  const TRIGGER_FRAME = 300;
  const EXPECTED_OFFSET_MS = -33.0;
  const EXPECTED_DEPTH_DB = 9.0;
  const TARGET_LUFS = -14.0;

  // 0. Independent ITU-R BS.1770-4 analytical calibration check
  const ituCalibration = runItuBs1770CalibrationCheck(SAMPLE_RATE);

  // Reference physical cut_hit SFX template
  const sfxTemplate = synthesizePhysicalSfx('cut_hit', SAMPLE_RATE, 0x45415204);

  const nominalCue: EarshotAudioCue = {
    id: 'tc-earshot-01-cut-hit',
    soundId: 'earshot_cut_hit_heavy',
    kind: 'cut_hit',
    triggerFrame: TRIGGER_FRAME,
    offsetMs: EXPECTED_OFFSET_MS,
    stopDownLeadFrames: 30,
    stopDownAttackMs: 200,
    stopDownDepthDb: EXPECTED_DEPTH_DB,
    releaseStartFrameOffset: 1,
    releaseDurationMs: 100,
    sfxGainDb: -3.5,
    pcmBuffer: sfxTemplate,
  };

  // 1. Positive Control (Full TC-EARSHOT-01 Mix)
  const positiveMix = renderEarshotMix([nominalCue], {
    sampleRate: SAMPLE_RATE,
    fps: FPS,
    durationSeconds: DURATION_SEC,
    targetLufs: TARGET_LUFS,
    enablePsychoacousticOffset: true,
    enableStopDownNotch: true,
    normalizeMasterToTargetLufs: true,
  });
  const positiveControl = evaluateEarshotMixPcm(
    positiveMix,
    sfxTemplate,
    TRIGGER_FRAME,
    EXPECTED_OFFSET_MS,
    EXPECTED_DEPTH_DB,
    TARGET_LUFS
  );

  // 2. Adversarial Negative Controls (ALL MUST FAIL the gate)
  const negativeControls: NegativeControlResult[] = [];

  // NEG-01: Missing psychoacoustic onset bias (0ms instead of -33ms)
  const negNoOffsetMix = renderEarshotMix([nominalCue], {
    sampleRate: SAMPLE_RATE,
    fps: FPS,
    durationSeconds: DURATION_SEC,
    targetLufs: TARGET_LUFS,
    enablePsychoacousticOffset: false,
    enableStopDownNotch: true,
    normalizeMasterToTargetLufs: true,
  });
  const negNoOffsetEval = evaluateEarshotMixPcm(negNoOffsetMix, sfxTemplate);
  negativeControls.push({
    id: 'NEG-01-NO-PSYCHOACOUSTIC-OFFSET',
    description: 'Disable psychoacoustic lead bias (SFX fires at F300 / 0ms instead of F298 / -33ms)',
    rejectedAsExpected: !negNoOffsetEval.passed,
    rejectionReasons: negNoOffsetEval.reasons,
  });

  // NEG-02: Missing Stop-Down Notch ducking (0 dB instead of 9.0 dB)
  const negNoDuckMix = renderEarshotMix([nominalCue], {
    sampleRate: SAMPLE_RATE,
    fps: FPS,
    durationSeconds: DURATION_SEC,
    targetLufs: TARGET_LUFS,
    enablePsychoacousticOffset: true,
    enableStopDownNotch: false,
    normalizeMasterToTargetLufs: true,
  });
  const negNoDuckEval = evaluateEarshotMixPcm(negNoDuckMix, sfxTemplate);
  negativeControls.push({
    id: 'NEG-02-NO-STOP-DOWN-NOTCH',
    description: 'Disable Stop-Down Notch ducking (0 dB attenuation in F270..300)',
    rejectedAsExpected: !negNoDuckEval.passed,
    rejectionReasons: negNoDuckEval.reasons,
  });

  // NEG-03: Wrong Stop-Down depth (2.0 dB instead of 9.0 dB)
  const negShallowDuckMix = renderEarshotMix(
    [{ ...nominalCue, stopDownDepthDb: 2.0 }],
    {
      sampleRate: SAMPLE_RATE,
      fps: FPS,
      durationSeconds: DURATION_SEC,
      targetLufs: TARGET_LUFS,
      enablePsychoacousticOffset: true,
      enableStopDownNotch: true,
      normalizeMasterToTargetLufs: true,
    }
  );
  const negShallowDuckEval = evaluateEarshotMixPcm(negShallowDuckMix, sfxTemplate);
  negativeControls.push({
    id: 'NEG-03-WRONG-DUCKING-DEPTH',
    description: 'Shallow Stop-Down depth (2.0 dB instead of 9.0 dB)',
    rejectedAsExpected: !negShallowDuckEval.passed,
    rejectionReasons: negShallowDuckEval.reasons,
  });

  // NEG-04: HB19 Global sidechain pumping injected outside the local notch
  const pumpedBed = new Float32Array(positiveMix.bedDucked.length);
  for (let i = 0; i < pumpedBed.length; i++) {
    const t = i / SAMPLE_RATE;
    // 2 Hz global sidechain pump of -3.0 dB across the entire track
    const pumpDb = -1.5 * (1 - Math.cos(2 * Math.PI * 2.0 * t));
    pumpedBed[i] = positiveMix.bedDucked[i] * dbToLinear(pumpDb);
  }
  const negPumpingEval = evaluateEarshotMixPcm(
    { ...positiveMix, bedDucked: pumpedBed },
    sfxTemplate
  );
  negativeControls.push({
    id: 'NEG-04-HB19-GLOBAL-SIDECHAIN-PUMPING',
    description: 'Inject 2 Hz -3.0 dB global sidechain pumping outside the local notch',
    rejectedAsExpected: !negPumpingEval.passed,
    rejectionReasons: negPumpingEval.reasons,
  });

  // NEG-05: Uncalibrated loudness (+4.0 dB hot master -> -10.0 LUFS instead of -14.0 LUFS)
  const hotMaster = new Float32Array(positiveMix.masterMix.length);
  const hotGain = dbToLinear(4.0);
  for (let i = 0; i < hotMaster.length; i++) hotMaster[i] = positiveMix.masterMix[i] * hotGain;
  const negHotLufsEval = evaluateEarshotMixPcm(
    { ...positiveMix, masterMix: hotMaster },
    sfxTemplate
  );
  negativeControls.push({
    id: 'NEG-05-WRONG-LUFS-CALIBRATION',
    description: 'Over-drive master mix by +4.0 dB (-10.0 LUFS instead of -14.0 LUFS)',
    rejectedAsExpected: !negHotLufsEval.passed,
    rejectionReasons: negHotLufsEval.reasons,
  });

  // NEG-06 (E2): Short 5ms -12 dB transient dropout outside local notch on bedDucked
  const dropoutBed = new Float32Array(positiveMix.bedDucked);
  const dropStart = Math.round(2.0 * SAMPLE_RATE);
  const dropLen = Math.round(0.005 * SAMPLE_RATE); // 5ms
  const dropGain = dbToLinear(-12.0);
  for (let i = dropStart; i < dropStart + dropLen && i < dropoutBed.length; i++) {
    dropoutBed[i] *= dropGain;
  }
  const negDropoutEval = evaluateEarshotMixPcm(
    { ...positiveMix, bedDucked: dropoutBed },
    sfxTemplate
  );
  negativeControls.push({
    id: 'NEG-06-HB19-5MS-12DB-DROPOUT',
    description: 'Inject 5ms -12 dB transient dropout at 2.00s on bedDucked (invisible to 100ms RMS)',
    rejectedAsExpected: !negDropoutEval.passed && negDropoutEval.hasGlobalSidechainPumping,
    rejectionReasons: negDropoutEval.reasons,
  });

  // NEG-07 (E2): masterMix-only pumping (bedDucked stays clean, masterMix is pumped)
  const pumpedMaster = new Float32Array(positiveMix.masterMix.length);
  for (let i = 0; i < pumpedMaster.length; i++) {
    const t = i / SAMPLE_RATE;
    const pumpDb = -1.5 * (1 - Math.cos(2 * Math.PI * 2.0 * t));
    pumpedMaster[i] = positiveMix.masterMix[i] * dbToLinear(pumpDb);
  }
  const negMasterPumpEval = evaluateEarshotMixPcm(
    { ...positiveMix, masterMix: pumpedMaster },
    sfxTemplate
  );
  negativeControls.push({
    id: 'NEG-07-HB19-MASTERMIX-ONLY-PUMPING',
    description: 'Inject 2 Hz -3.0 dB pumping on masterMix only while bedDucked remains clean',
    rejectedAsExpected: !negMasterPumpEval.passed && negMasterPumpEval.hasGlobalSidechainPumping,
    rejectionReasons: negMasterPumpEval.reasons,
  });

  // NEG-08 (E2): Symmetric shallow ducking violation (8.70 dB = -0.30 dB outside 9.00 ±0.25 dB)
  const negSymShallowMix = renderEarshotMix(
    [{ ...nominalCue, stopDownDepthDb: 8.7 }],
    {
      sampleRate: SAMPLE_RATE,
      fps: FPS,
      durationSeconds: DURATION_SEC,
      targetLufs: TARGET_LUFS,
      enablePsychoacousticOffset: true,
      enableStopDownNotch: true,
      normalizeMasterToTargetLufs: true,
    }
  );
  const negSymShallowEval = evaluateEarshotMixPcm(negSymShallowMix, sfxTemplate);
  negativeControls.push({
    id: 'NEG-08-SYMMETRIC-DUCK-SHALLOW-8.70DB',
    description: 'Symmetric shallow ducking violation: 8.70 dB (-0.30 dB below 9.00 ±0.25 dB)',
    rejectedAsExpected: !negSymShallowEval.passed,
    rejectionReasons: negSymShallowEval.reasons,
  });

  // NEG-09 (E2): Symmetric deep ducking violation (9.30 dB = +0.30 dB outside 9.00 ±0.25 dB)
  const negSymDeepMix = renderEarshotMix(
    [{ ...nominalCue, stopDownDepthDb: 9.3 }],
    {
      sampleRate: SAMPLE_RATE,
      fps: FPS,
      durationSeconds: DURATION_SEC,
      targetLufs: TARGET_LUFS,
      enablePsychoacousticOffset: true,
      enableStopDownNotch: true,
      normalizeMasterToTargetLufs: true,
    }
  );
  const negSymDeepEval = evaluateEarshotMixPcm(negSymDeepMix, sfxTemplate);
  negativeControls.push({
    id: 'NEG-09-SYMMETRIC-DUCK-DEEP-9.30DB',
    description: 'Symmetric deep ducking violation: 9.30 dB (+0.30 dB above 9.00 ±0.25 dB)',
    rejectedAsExpected: !negSymDeepEval.passed,
    rejectionReasons: negSymDeepEval.reasons,
  });

  const allNegativeControlsRejected = negativeControls.every((c) => c.rejectedAsExpected);
  const overallPassed = ituCalibration.passed && positiveControl.passed && allNegativeControlsRejected;

  let failureReason: string | undefined;
  if (!ituCalibration.passed) {
    failureReason = `ITU-R BS.1770-4 calibration check failed (err=${ituCalibration.errorLu} LU)`;
  } else if (!positiveControl.passed) {
    failureReason = `Positive control failed: ${positiveControl.reasons.join('; ')}`;
  } else if (!allNegativeControlsRejected) {
    const failedNegs = negativeControls.filter((c) => !c.rejectedAsExpected).map((c) => c.id);
    failureReason = `Adversarial negative controls not rejected: ${failedNegs.join(', ')}`;
  }

  const summary: EarshotPsychoacousticSummary = {
    testCaseId: 'TC-EARSHOT-01',
    standard: 'ISO/IEC/IEEE 29148:2018 (PRD v2.1.0 §0 & §8.5)',
    evaluatedAt: new Date().toISOString(),
    workload: {
      sampleRate: SAMPLE_RATE,
      fps: FPS,
      durationSeconds: DURATION_SEC,
      nominalTriggerFrame: TRIGGER_FRAME,
      nominalTriggerSec: TRIGGER_FRAME / FPS,
      expectedOffsetMs: EXPECTED_OFFSET_MS,
      expectedOnsetFrame: 298,
      expectedNotchStartFrame: 270,
      expectedNotchEndFrame: 300,
      expectedReleaseFrame: 301,
      expectedStopDownDepthDb: EXPECTED_DEPTH_DB,
      targetLufs: TARGET_LUFS,
    },
    ituBs1770CalibrationCheck: ituCalibration,
    positiveControl,
    negativeControls,
    allNegativeControlsRejected,
    verdict: overallPassed ? 'PASSED' : 'FAILED',
    failureReason,
  };

  const outDirs = [
    path.resolve(__dirname, '..', '..', 'tests', 'm3_gate'),
    path.resolve(__dirname, 'm3_gate'),
  ];
  for (const dir of outDirs) {
    if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(
      path.join(dir, 'earshot_psychoacoustic_summary.json'),
      JSON.stringify(summary, null, 2),
      'utf-8'
    );
  }

  console.log('\n[ITU-R BS.1770-4 CALIBRATION]');
  console.log(
    `  -> 997 Hz 0 dBFS Sine    : ${ituCalibration.measuredLufs} LUFS (Expected: ${ituCalibration.expectedLufs}, Err: ${ituCalibration.errorLu} LU) [${ituCalibration.passed ? 'OK' : 'FAIL'}]`
  );
  console.log('\n[TC-EARSHOT-01 POSITIVE CONTROL METRICS]');
  console.log(
    `  -> Onset Bias (SFX CC)   : ${positiveControl.onsetCrossCorrSfxMs} ms | Frame ${positiveControl.onsetDetectedFrame} (Expected: -33.0 ms, F298)`
  );
  console.log(
    `  -> Onset Bias (Master CC): ${positiveControl.onsetCrossCorrMasterMs} ms | corr=${positiveControl.onsetCrossCorrMasterPeak}`
  );
  console.log(
    `  -> Onset Bias (Energy)   : ${positiveControl.onsetEnergyDetectorMs} ms (Independent detector)`
  );
  console.log(
    `  -> Ramp [4.50..4.70s]    : [${positiveControl.rampSubWindowAttenuationsDb.join(', ')}] dB (Monotonic: ${positiveControl.rampMonotonicDecrease})`
  );
  console.log(
    `  -> Stop-Down Notch Floor : -${positiveControl.notchFloorAttenuationDb} dB (Expected: -9.00 ±0.25 dB)`
  );
  console.log(
    `  -> F301 Release Rise     : +${positiveControl.releaseImmediateRiseDb} dB | Post-recovery delta: ${positiveControl.postRecoveryDeltaDb} dB`
  );
  console.log(
    `  -> HB19 Global Pumping   : maxDev=${positiveControl.globalPumpingMaxDevDb} dB (Pumping: ${positiveControl.hasGlobalSidechainPumping})`
  );
  console.log(
    `  -> BS.1770-4 Loudness    : Bed=${positiveControl.bedBaselineLufs} LUFS | Master=${positiveControl.masterIntegratedLufs} LUFS | Peak=${positiveControl.masterSamplePeakDbfs} dBFS`
  );
  console.log('\n[ADVERSARIAL NEGATIVE CONTROLS]');
  for (const neg of negativeControls) {
    console.log(`  -> ${neg.id}: ${neg.rejectedAsExpected ? 'REJECTED (PASS)' : 'MISSED (FAIL)'}`);
  }
  console.log(`\nTC-EARSHOT-01 VERDICT: ${summary.verdict}${failureReason ? ` (${failureReason})` : ''}`);

  return summary;
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  runEarshotPsychoacousticSuite()
    .then((s) => {
      if (s.verdict !== 'PASSED') process.exit(1);
    })
    .catch((err) => {
      console.error('[TC-EARSHOT-01-FATAL]', err);
      process.exit(1);
    });
}
