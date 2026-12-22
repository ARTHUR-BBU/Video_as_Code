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
  releaseImmediateRiseDb: number;
  postRecoveryDeltaDb: number;
  globalPumpingMaxDevDb: number;
  globalPumpingRmsDevDb: number;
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
  const notchFloorAttenuationDb =
    measureRmsDb(bedBaseline, s(4.72), s(5.0)) - measureRmsDb(bedDucked, s(4.72), s(5.0));
  if (Math.abs(notchFloorAttenuationDb - expectedDepthDb) > 0.25) {
    reasons.push(
      `Stop-Down Notch floor attenuation mismatch: measured=${notchFloorAttenuationDb.toFixed(3)} dB, expected=${expectedDepthDb.toFixed(2)} dB (±0.25 dB)`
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

  // 4. Zero global sidechain pumping (HB19) outside local notch [4.50s, 5.15s]
  const pumping = measureGlobalSidechainPumping(
    bedDucked,
    bedBaseline,
    sampleRate,
    [{ startSec: 4.5, endSec: 5.15 }],
    0.25
  );
  if (pumping.hasGlobalSidechainPumping) {
    reasons.push(
      `HB19 Global sidechain pumping detected outside notch: maxDev=${pumping.maxAbsDeviationDb.toFixed(3)} dB`
    );
  }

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
    releaseImmediateRiseDb: +releaseImmediateRiseDb.toFixed(4),
    postRecoveryDeltaDb: +postRecoveryDeltaDb.toFixed(5),
    globalPumpingMaxDevDb: +pumping.maxAbsDeviationDb.toFixed(5),
    globalPumpingRmsDevDb: +pumping.rmsDeviationDb.toFixed(5),
    hasGlobalSidechainPumping: pumping.hasGlobalSidechainPumping,
    bedBaselineLufs: +bedLufs.integratedLufs.toFixed(4),
    masterIntegratedLufs: +masterLufs.integratedLufs.toFixed(4),
    masterSamplePeakDbfs: +masterLufs.samplePeakDbfs.toFixed(4),
  };
}

/**
 * Analytical calibration check for the ITU-R BS.1770-4 meter using a 997 Hz sine wave
 * (per EBU Tech 3341 / ITU-R BS.1770-4 reference test signal: a 0 dBFS peak 997 Hz mono sine
 * has exact theoretical loudness of -3.01 LUFS ± 0.10 LU).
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
  return {
    referenceSignal: '997 Hz 0 dBFS peak mono sine (4.0s, EBU Tech 3341)',
    expectedLufs,
    measuredLufs: +report.integratedLufs.toFixed(4),
    errorLu: +errorLu.toFixed(4),
    passed: errorLu <= 0.1,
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
