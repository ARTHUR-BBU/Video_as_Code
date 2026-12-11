/**
 * Video-as-Code Studio - M1.3 Background Tab Throttling & Visibility Recovery Benchmark
 * Standard: ISO/IEC/IEEE 29148:2018 | PRD v2.1.2 §8.2 Use Case 5 (TC-SYNC-03)
 *
 * ZERO-COMPROMISE STRICT F300 & AUDIO_OUTPUT_TIMESTAMP CONTRACT (Codex Re-Audit Remediation):
 * 1. 严格 F300 冻结：validateStrictF300Freeze(clk, vid, cvs) 严格要求 clk === 300 && vid === 300 && cvs === 300（零容差）；
 * 2. 必失败反例（Negative Controls）：
 *    - F299/F299/F299 冻结必须拒绝；
 *    - F301/F301/F301 冻结必须拒绝；
 *    - 恢复误差序列 [14.2, 11.5, 9.8, ...] 超差（>8.0ms）必须拒绝；
 * 3. 真实用户播放按钮 [data-testid="vac-transport-play"] 启动与恢复；
 * 4. 独立音画测量：rVFC 采样 metadata.mediaTime（真实视频送显）对比 AudioContext.getOutputTimestamp()
 *    外推至 metadata.expectedDisplayTime（真实独立音频时间源），主时钟不被视频重写，恢复 <= 2 帧且 |e(t)| < 8.0ms。
 */

import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { launchStudio, StudioInstance } from '../server/studio_launcher.js';
import { ChromeCdpHarness } from './chrome_cdp_harness.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

export interface VisibilityThrottleSummary {
  testCaseId: 'TC-SYNC-03';
  standard: 'ISO/IEC/IEEE 29148:2018 (PRD v2.1.2 §8.2 Use Case 5)';
  evaluatedAt: string;
  driver: 'CHROME_CDP_REAL_WINDOW_VISIBILITY_AND_AUDIO_OUTPUT_TIMESTAMP_RVFC';
  freezeTargetFrame: number;
  hiddenDurationMs: number;
  maxRecoveryFramesBudget: number;
  maxPostRecoveryErrorMsBudget: number;
  metrics: {
    nativeHiddenEvents: number;
    nativeVisibleEvents: number;
    frozenClockFrame: number;
    frozenVideoFrame: number;
    frozenCanvasFrame: number;
    frozenStrictlyAt300: boolean;
    frozenCanvasMad: number;
    frozenCanvasPixelsValid: boolean;
    frozenRoiMad299: number;
    frozenRoiMad300: number;
    frozenRoiMad301: number;
    frozenRoiIdentityValid: boolean;
    freezeF299Rejected: boolean;
    freezeF301Rejected: boolean;
    frozenF299PixelsRejected: boolean;
    frozenF301PixelsRejected: boolean;
    frozenWrongPixelsRejected: boolean;
    overshootErrorRejected: boolean;
    audioClockSource: string;
    allAudioSourcesValid: boolean;
    firstSampledMediaTimeS: number;
    bogusSamplesWhileHidden: number;
    recoveryFrames: number;
    postRecoveryMaxAbsErrorMs: number;
    postRecoverySampleCount: number;
    hasPhysicalVariance: boolean;
  };
  verdict: 'PASSED' | 'FAILED';
  failureReason?: string;
  /** Non-gating forensic trace of the full 60-sample recovery window (every run, pass or fail). */
  diagnostics?: Record<string, unknown>;
}

const FREEZE_TARGET_FRAME = 300;
const PRE_ROLL_START_FRAME = 240;
const HIDDEN_DURATION_MS = 3000;
const MAX_RECOVERY_FRAMES_BUDGET = 2;
const MAX_POST_RECOVERY_ERROR_MS_BUDGET = 8.0;
const MAX_FREEZE_CANVAS_MAD = 22.0;
const MAX_FREEZE_ROI_IDENTITY_MAD = 4.5;

function resolveSyncAssetOnDisk(filename: string): string {
  const candidates = [
    path.resolve(__dirname, '..', '..', 'tests', 'tc_sync_01', filename),
    path.resolve(__dirname, 'tc_sync_01', filename)
  ];
  for (const p of candidates) {
    if (fs.existsSync(p)) return p;
  }
  return candidates[0];
}

function decodeFfmpegRgba(mp4Path: string, timestampS: number, vf: string): Uint8Array {
  const buf = execFileSync(
    'ffmpeg',
    [
      '-hide_banner',
      '-loglevel',
      'error',
      '-ss',
      timestampS.toFixed(6),
      '-i',
      mp4Path,
      '-frames:v',
      '1',
      '-vf',
      vf,
      '-f',
      'rawvideo',
      '-pix_fmt',
      'rgba',
      'pipe:1'
    ],
    { maxBuffer: 2 * 1024 * 1024 }
  );
  return new Uint8Array(buf);
}

function computeRgbaMeanAbsDiff(a: Uint8Array, b: Uint8Array): number {
  if (a.length === 0 || b.length === 0 || a.length !== b.length) return 255;
  let sum = 0;
  let count = 0;
  for (let i = 0; i < a.length; i += 4) {
    sum += Math.abs(a[i] - b[i]) + Math.abs(a[i + 1] - b[i + 1]) + Math.abs(a[i + 2] - b[i + 2]);
    count += 3;
  }
  return count > 0 ? +(sum / count).toFixed(4) : 255;
}

function computeSubRectRgbaMeanAbsDiff(
  a: Uint8Array,
  b: Uint8Array,
  width: number,
  height: number,
  rx: number,
  ry: number,
  rw: number,
  rh: number
): number {
  const expectedBytes = width * height * 4;
  if (a.length !== expectedBytes || b.length !== expectedBytes) return 255;
  let sum = 0;
  let count = 0;
  for (let y = ry; y < ry + rh; y++) {
    for (let x = rx; x < rx + rw; x++) {
      const idx = (y * width + x) * 4;
      sum += Math.abs(a[idx] - b[idx]) + Math.abs(a[idx + 1] - b[idx + 1]) + Math.abs(a[idx + 2] - b[idx + 2]);
      count += 3;
    }
  }
  return count > 0 ? +(sum / count).toFixed(4) : 255;
}

export function validateFrozenCanvasPixels(
  candidateRgba: Uint8Array,
  gtF300: Uint8Array,
  gtF299?: Uint8Array,
  gtF301?: Uint8Array
): { passed: boolean; mad: number } {
  const expectedBytes = 320 * 180 * 4;
  if (candidateRgba.length !== expectedBytes || gtF300.length !== expectedBytes) {
    return { passed: false, mad: 255 };
  }
  const mad = computeRgbaMeanAbsDiff(candidateRgba, gtF300);
  if (mad < 0 || mad > MAX_FREEZE_CANVAS_MAD) {
    return { passed: false, mad };
  }
  if (gtF299 && gtF301) {
    const fullMad299 = computeRgbaMeanAbsDiff(candidateRgba, gtF299);
    const fullMad301 = computeRgbaMeanAbsDiff(candidateRgba, gtF301);
    // Overlay ROI (1360..1880, 30..170 in 1920x1080) scaled to 320x180 -> (226, 5, 87, 23)
    const subMad299 = computeSubRectRgbaMeanAbsDiff(candidateRgba, gtF299, 320, 180, 226, 5, 87, 23);
    const subMad300 = computeSubRectRgbaMeanAbsDiff(candidateRgba, gtF300, 320, 180, 226, 5, 87, 23);
    const subMad301 = computeSubRectRgbaMeanAbsDiff(candidateRgba, gtF301, 320, 180, 226, 5, 87, 23);
    const identityOk =
      mad < fullMad299 &&
      mad < fullMad301 &&
      subMad300 < subMad299 * 0.95 &&
      subMad300 < subMad301 * 0.95;
    return { passed: identityOk, mad };
  }
  return { passed: true, mad };
}

export function validateFrozenRoiIdentity(
  candidateRoi: Uint8Array,
  gt299: Uint8Array,
  gt300: Uint8Array,
  gt301: Uint8Array
): { passed: boolean; mad299: number; mad300: number; mad301: number } {
  const expectedBytes = 520 * 140 * 4;
  if (
    candidateRoi.length !== expectedBytes ||
    gt299.length !== expectedBytes ||
    gt300.length !== expectedBytes ||
    gt301.length !== expectedBytes
  ) {
    return { passed: false, mad299: 255, mad300: 255, mad301: 255 };
  }
  const mad299 = computeRgbaMeanAbsDiff(candidateRoi, gt299);
  const mad300 = computeRgbaMeanAbsDiff(candidateRoi, gt300);
  const mad301 = computeRgbaMeanAbsDiff(candidateRoi, gt301);
  const passed =
    mad300 >= 0 &&
    mad300 <= MAX_FREEZE_ROI_IDENTITY_MAD &&
    mad300 < mad299 * 0.6 &&
    mad300 < mad301 * 0.6;
  return { passed, mad299, mad300, mad301 };
}

export function validateStrictF300Freeze(
  clockFrame: number,
  videoFrame: number,
  canvasFrame: number
): boolean {
  return (
    clockFrame === FREEZE_TARGET_FRAME &&
    videoFrame === FREEZE_TARGET_FRAME &&
    canvasFrame === FREEZE_TARGET_FRAME
  );
}

export function validateRecoveryTrace(errors: number[]): {
  passed: boolean;
  recoveryFrames: number;
  postRecoveryMaxAbsErrorMs: number;
  hasPhysicalVariance: boolean;
} {
  if (!Array.isArray(errors) || errors.length < 60) {
    return { passed: false, recoveryFrames: -1, postRecoveryMaxAbsErrorMs: -1, hasPhysicalVariance: false };
  }
  let firstRecovered = -1;
  for (let i = 0; i < errors.length; i++) {
    if (errors.slice(i).every((e) => e < MAX_POST_RECOVERY_ERROR_MS_BUDGET)) {
      firstRecovered = i + 1;
      break;
    }
  }
  const settledSlice = firstRecovered > 0 ? errors.slice(firstRecovered - 1) : errors;
  const postRecoveryMaxAbsErrorMs = +Math.max(...settledSlice).toFixed(4);
  const minErr = Math.min(...settledSlice);
  const maxErr = Math.max(...settledSlice);
  const hasPhysicalVariance = maxErr - minErr > 0;
  const passed =
    firstRecovered >= 1 &&
    firstRecovered <= MAX_RECOVERY_FRAMES_BUDGET &&
    postRecoveryMaxAbsErrorMs >= 0 &&
    postRecoveryMaxAbsErrorMs < MAX_POST_RECOVERY_ERROR_MS_BUDGET &&
    hasPhysicalVariance;
  return { passed, recoveryFrames: firstRecovered, postRecoveryMaxAbsErrorMs, hasPhysicalVariance };
}

async function clickElementCenter(harness: ChromeCdpHarness, selector: string): Promise<void> {
  const rect = await harness.evaluate<{ x: number; y: number }>(
    `(() => {
      const el = document.querySelector('${selector}');
      if (!el) throw new Error('Element not found: ${selector}');
      const r = el.getBoundingClientRect();
      return { x: r.left + r.width / 2, y: r.top + r.height / 2 };
    })()`
  );
  await harness.send('Input.dispatchMouseEvent', { type: 'mousePressed', x: rect.x, y: rect.y, button: 'left', clickCount: 1 });
  await harness.send('Input.dispatchMouseEvent', { type: 'mouseReleased', x: rect.x, y: rect.y, button: 'left', clickCount: 1 });
}

export async function runVisibilityThrottleBenchmark(): Promise<VisibilityThrottleSummary> {
  console.log('\n' + '='.repeat(80));
  console.log('M1.3 GATE (C2): STRICT F300 FREEZE & AUDIO_OUTPUT_TIMESTAMP rVFC RECOVERY (TC-SYNC-03)');
  console.log(`Criteria: Strict ===F300 | 0 bogus samples | AudioContext.getOutputTimestamp vs mediaTime < ${MAX_POST_RECOVERY_ERROR_MS_BUDGET}ms <= ${MAX_RECOVERY_FRAMES_BUDGET}f`);
  console.log('='.repeat(80));

  // Pure unit negative controls (must always hold)
  const freezeF299Rejected = !validateStrictF300Freeze(299, 299, 299);
  const freezeF301Rejected = !validateStrictF300Freeze(301, 301, 301);
  const freezeMp4Path = resolveSyncAssetOnDisk('sync_test_1080p60_15s.mp4');
  const gtF299 = decodeFfmpegRgba(
    freezeMp4Path,
    299 / 60,
    'scale=320:180:flags=bilinear'
  );
  const gtF300 = decodeFfmpegRgba(
    freezeMp4Path,
    FREEZE_TARGET_FRAME / 60,
    'scale=320:180:flags=bilinear'
  );
  const gtF301 = decodeFfmpegRgba(
    freezeMp4Path,
    301 / 60,
    'scale=320:180:flags=bilinear'
  );
  const gtRoi299 = decodeFfmpegRgba(freezeMp4Path, 299 / 60, 'crop=520:140:1360:30');
  const gtRoi300 = decodeFfmpegRgba(freezeMp4Path, 300 / 60, 'crop=520:140:1360:30');
  const gtRoi301 = decodeFfmpegRgba(freezeMp4Path, 301 / 60, 'crop=520:140:1360:30');
  const solidMagentaRoi = new Uint8Array(520 * 140 * 4);
  for (let i = 0; i < solidMagentaRoi.length; i += 4) {
    solidMagentaRoi[i] = 255;
    solidMagentaRoi[i + 1] = 0;
    solidMagentaRoi[i + 2] = 255;
    solidMagentaRoi[i + 3] = 255;
  }
  const truncated4 = gtRoi300.slice(0, 4);
  const frozenF299PixelsRejected =
    !validateFrozenRoiIdentity(gtRoi299, gtRoi299, gtRoi300, gtRoi301).passed &&
    !validateFrozenCanvasPixels(gtF299, gtF300, gtF299, gtF301).passed;
  const frozenF301PixelsRejected =
    !validateFrozenRoiIdentity(gtRoi301, gtRoi299, gtRoi300, gtRoi301).passed &&
    !validateFrozenCanvasPixels(gtF301, gtF300, gtF299, gtF301).passed;
  const frozenWrongPixelsRejected =
    !validateFrozenRoiIdentity(solidMagentaRoi, gtRoi299, gtRoi300, gtRoi301).passed &&
    !validateFrozenRoiIdentity(truncated4, gtRoi299, gtRoi300, gtRoi301).passed &&
    !validateFrozenCanvasPixels(gtF300.slice(0, 4), gtF300, gtF299, gtF301).passed;
  const overshootErrorRejected = !validateRecoveryTrace(
    Array.from({ length: 60 }, (_, i) => (i < 4 ? 14.2 - i * 1.1 : 3.5 + (i % 3) * 0.4))
  ).passed;

  let nativeHiddenEvents = -1;
  let nativeVisibleEvents = -1;
  let frozenClockFrame = -1;
  let frozenVideoFrame = -1;
  let frozenCanvasFrame = -1;
  let frozenStrictlyAt300 = false;
  let frozenCanvasMad = -1;
  let frozenCanvasPixelsValid = false;
  let frozenRoiMad299 = -1;
  let frozenRoiMad300 = -1;
  let frozenRoiMad301 = -1;
  let frozenRoiIdentityValid = false;
  let audioClockSource = '';
  let allAudioSourcesValid = false;
  let firstSampledMediaTimeS = -1;
  let bogusSamplesWhileHidden = -1;
  let recoveryFrames = -1;
  let postRecoveryMaxAbsErrorMs = -1;
  let postRecoverySampleCount = 0;
  let hasPhysicalVariance = false;
  let failureReason: string | undefined;
  let recoveryDiag: Record<string, unknown> | undefined;

  let studio: StudioInstance | null = null;
  let harness: ChromeCdpHarness | null = null;

  try {
    const mod = await import('../src/sync/visibilityGuard.js').catch(() => null);
    if (!mod || typeof mod.createVisibilityGuard !== 'function') {
      failureReason = 'SKELETON_AUDIT_MODE: M1.3 visibilityGuard (src/sync/visibilityGuard.ts) not yet implemented';
    } else {
      studio = await launchStudio({ viewportPort: 8848, daemonStartPort: 9720 });
      const viewportUrl = studio.viewportUrl;
      const daemonPort = studio.daemonPort;

      harness = new ChromeCdpHarness(9230, { enableBackgroundThrottling: true });
      await harness.connect();
      await harness.navigate(viewportUrl);

      await harness.waitForCondition(
        `Boolean(
          window.__VAC_STUDIO_READY__ &&
          window.__VAC_REMOTION_READY__ &&
          typeof window.__VAC_GET_AUDIO_CLOCK_AT_DISPLAY_MS__ === 'function' &&
          typeof window.__VAC_GET_MASTER_CLOCK_STATE__ === 'function' &&
          typeof window.__VAC_GET_MASTER_CLOCK_TIME_S__ === 'function' &&
          typeof window.__VAC_SELECT_DIFF_ASSET__ === 'function' &&
          typeof window.__VAC_SEEK__ === 'function' &&
          document.querySelector('[data-testid="vac-transport-play"]') instanceof HTMLElement &&
          document.getElementById('vac-ref-video') instanceof HTMLVideoElement &&
          document.getElementById('vac-ref-diff-canvas') instanceof HTMLCanvasElement
        )`,
        15000
      );

      const mediaUrl = `http://127.0.0.1:${daemonPort}/api/media/sync-assets/sync_test_1080p60_15s.mp4`;
      await harness.evaluate(`window.__VAC_SELECT_DIFF_ASSET__('asset_a_900f', 900, 60, '${mediaUrl}')`, true, 15000);

      // Install test-owned independent visibilitychange observer
      await harness.evaluate(
        `(() => {
          window.__TEST_VIS_PROBE__ = { hiddenEvents: 0, visibleEvents: 0 };
          document.addEventListener('visibilitychange', () => {
            if (document.hidden) window.__TEST_VIS_PROBE__.hiddenEvents++;
            else window.__TEST_VIS_PROBE__.visibleEvents++;
          });
        })()`,
        false
      );

      // Calibrate real OS minimize latency once (in frames @ 60fps) so we land on exact F300
      await harness.setWindowState('normal');
      const tMin0 = performance.now();
      await harness.setWindowState('minimized');
      await harness.waitForCondition(`document.hidden === true`, 3000, 2);
      const minLatencyMs = performance.now() - tMin0;
      await harness.setWindowState('normal');
      await harness.waitForCondition(`document.hidden === false`, 3000, 5);
      await new Promise((r) => setTimeout(r, 200));

      let leadFrames = Math.max(1, Math.min(18, Math.round(minLatencyMs / 16.667)));

      let capturedFreezeAt300 = false;
      let atFreezeSnapshot: any = null;

      // Try up to 30 clean pre-roll passes to hit strict === F300 on OS window minimize (zero tolerance on assertion!)
      for (let attempt = 0; attempt < 30; attempt++) {
        await harness.evaluate(`window.__TEST_VIS_PROBE__ = { hiddenEvents: 0, visibleEvents: 0 };`, false);
        const seqBefore = await harness.evaluate<number>(
          `Number(document.getElementById('vac-ref-diff-canvas').dataset.decodedReady || 0)`
        );
        await harness.evaluate(`window.__VAC_SEEK__(${PRE_ROLL_START_FRAME})`, false);
        await harness.waitForCondition(
          `Number(document.getElementById('vac-ref-diff-canvas').dataset.decodedReady || 0) > ${seqBefore}`,
          5000,
          10
        );

        const triggerFrame = FREEZE_TARGET_FRAME - leadFrames;
        await clickElementCenter(harness, '[data-testid="vac-transport-play"]');
        await harness.waitForCondition(
          `Math.round(Number(window.__VAC_GET_MASTER_CLOCK_TIME_S__()) * 60) >= ${triggerFrame}`,
          5000,
          12
        );

        await harness.setWindowState('minimized');
        await harness.waitForCondition(`document.hidden === true && window.__TEST_VIS_PROBE__.hiddenEvents >= 1`, 3000, 5);
        await harness.waitForCondition(`!document.getElementById('vac-ref-video')?.seeking`, 500, 5).catch(() => {});

        atFreezeSnapshot = await harness.evaluate<any>(
          `(() => {
            const v = document.getElementById('vac-ref-video');
            const c = document.getElementById('vac-ref-diff-canvas');
            return {
              sampleCount: Array.isArray(window.__VAC_TELEMETRY_SAMPLES__) ? window.__VAC_TELEMETRY_SAMPLES__.length : -1,
              clockFrame: Math.round(Number(window.__VAC_GET_MASTER_CLOCK_TIME_S__()) * 60),
              videoFrame: v ? Math.round(v.currentTime * 60) : -1,
              canvasFrame: c ? Number(c.dataset.frame ?? -1) : -1,
              clockState: String(window.__VAC_GET_MASTER_CLOCK_STATE__()),
              videoPaused: v ? v.paused : false
            };
          })()`
        );

        if (validateStrictF300Freeze(atFreezeSnapshot.clockFrame, atFreezeSnapshot.videoFrame, atFreezeSnapshot.canvasFrame)) {
          capturedFreezeAt300 = true;
          break;
        }

        // Adjust leadFrames by damped observed delta for next attempt
        const delta = atFreezeSnapshot.clockFrame - FREEZE_TARGET_FRAME;
        const step = Math.abs(delta) <= 2 ? Math.sign(delta) : Math.round(delta * 0.6);
        leadFrames = Math.max(0, Math.min(35, leadFrames + step));
        await harness.setWindowState('normal');
        await harness.waitForCondition(`document.hidden === false`, 3000, 5);
        await new Promise((r) => setTimeout(r, 200));
      }

      // Wait full 3000ms while genuinely hidden
      await new Promise((r) => setTimeout(r, HIDDEN_DURATION_MS));

      const endHidden = await harness.evaluate<any>(
        `(() => {
          const v = document.getElementById('vac-ref-video');
          const c = document.getElementById('vac-ref-diff-canvas');
          const r = document.getElementById('vac-ref-roi-canvas');
          const readB64 = (el) => {
            if (!el) return '';
            const ctx = el.getContext('2d', { willReadFrequently: true });
            if (!ctx) return '';
            const bytes = new Uint8Array(ctx.getImageData(0, 0, el.width, el.height).data.buffer);
            let bin = '';
            const chunk = 0x8000;
            for (let i = 0; i < bytes.length; i += chunk) {
              bin += String.fromCharCode(...bytes.subarray(i, i + chunk));
            }
            return btoa(bin);
          };
          return {
            sampleCount: Array.isArray(window.__VAC_TELEMETRY_SAMPLES__) ? window.__VAC_TELEMETRY_SAMPLES__.length : -1,
            clockFrame: Math.round(Number(window.__VAC_GET_MASTER_CLOCK_TIME_S__()) * 60),
            videoFrame: v ? Math.round(v.currentTime * 60) : -1,
            canvasFrame: c ? Number(c.dataset.frame ?? -1) : -1,
            clockState: String(window.__VAC_GET_MASTER_CLOCK_STATE__()),
            videoPaused: v ? v.paused : false,
            hiddenEvents: window.__TEST_VIS_PROBE__.hiddenEvents,
            canvasB64: readB64(c),
            roiB64: readB64(r)
          };
        })()`
      );

      frozenClockFrame = endHidden.clockFrame;
      frozenVideoFrame = endHidden.videoFrame;
      frozenCanvasFrame = endHidden.canvasFrame;

      const candidateFrozenRgba = endHidden.canvasB64
        ? new Uint8Array(Buffer.from(String(endHidden.canvasB64), 'base64'))
        : new Uint8Array(0);
      const frozenPixelCheck = validateFrozenCanvasPixels(candidateFrozenRgba, gtF300, gtF299, gtF301);
      frozenCanvasMad = frozenPixelCheck.mad;
      frozenCanvasPixelsValid = frozenPixelCheck.passed;

      const candidateFrozenRoi = endHidden.roiB64
        ? new Uint8Array(Buffer.from(String(endHidden.roiB64), 'base64'))
        : new Uint8Array(0);
      const frozenRoiCheck = validateFrozenRoiIdentity(candidateFrozenRoi, gtRoi299, gtRoi300, gtRoi301);
      frozenRoiMad299 = frozenRoiCheck.mad299;
      frozenRoiMad300 = frozenRoiCheck.mad300;
      frozenRoiMad301 = frozenRoiCheck.mad301;
      frozenRoiIdentityValid = frozenRoiCheck.passed;

      frozenStrictlyAt300 =
        capturedFreezeAt300 &&
        atFreezeSnapshot?.clockState === 'PAUSED' &&
        endHidden.clockState === 'PAUSED' &&
        Boolean(atFreezeSnapshot?.videoPaused) &&
        endHidden.videoPaused &&
        validateStrictF300Freeze(endHidden.clockFrame, endHidden.videoFrame, endHidden.canvasFrame) &&
        frozenCanvasPixelsValid &&
        frozenRoiIdentityValid;

      bogusSamplesWhileHidden =
        atFreezeSnapshot?.sampleCount >= 0 && endHidden.sampleCount >= 0
          ? endHidden.sampleCount - atFreezeSnapshot.sampleCount
          : -1;

      // Restore window and settle compositor surface
      await harness.setWindowState('normal');
      await harness.waitForCondition(`document.hidden === false && window.__TEST_VIS_PROBE__.visibleEvents >= 1`, 3000, 10);
      await new Promise((r) => setTimeout(r, 400));

      // Mount rVFC presentation probe BEFORE clicking Play so frame 0 from resume entry is guaranteed captured
      await harness.evaluate(
        `(() => {
          window.__TEST_RVFC_PROMISE__ = new Promise((resolve) => {
            const errorsMs = [];
            const sources = [];
            let firstMediaTimeS = -1;
            const v = document.getElementById('vac-ref-video');
            let lastMt = -1;
            const diag = { longTasks: [], rafGaps: [], mediaTimesMs: [], expectedMs: [], rates: [], droppedFrames: -1, totalFrames: -1 };
            const q0 = v.getVideoPlaybackQuality ? v.getVideoPlaybackQuality() : null;
            let diagDone = false;
            try {
              new PerformanceObserver((l) => {
                for (const e of l.getEntries()) diag.longTasks.push({ at: +e.startTime.toFixed(1), dur: +e.duration.toFixed(1) });
              }).observe({ entryTypes: ['longtask'] });
            } catch (e) {}
            let lastRafTs = performance.now();
            const rafLoop = (ts) => {
              diag.rafGaps.push(+(ts - lastRafTs).toFixed(1));
              lastRafTs = ts;
              if (!diagDone) requestAnimationFrame(rafLoop);
            };
            requestAnimationFrame(rafLoop);
            function onPresented(_now, meta) {
              if (meta.mediaTime === lastMt && lastMt >= 0) {
                v.requestVideoFrameCallback(onPresented);
                return;
              }
              lastMt = meta.mediaTime;
              if (firstMediaTimeS < 0) firstMediaTimeS = meta.mediaTime;
              const videoMs = meta.mediaTime * 1000;
              const audioSample = window.__VAC_GET_AUDIO_CLOCK_AT_DISPLAY_MS__(meta.expectedDisplayTime);
              const audioMs = Number(audioSample.timeS) * 1000;
              sources.push(audioSample.source);
              diag.mediaTimesMs.push(+videoMs.toFixed(3));
              diag.expectedMs.push(+meta.expectedDisplayTime.toFixed(2));
              diag.rates.push(v.playbackRate);
              errorsMs.push(Math.abs(videoMs - audioMs));
              if (errorsMs.length >= 60) {
                diagDone = true;
                const q1 = v.getVideoPlaybackQuality ? v.getVideoPlaybackQuality() : null;
                if (q0 && q1) {
                  diag.droppedFrames = q1.droppedVideoFrames - q0.droppedVideoFrames;
                  diag.totalFrames = q1.totalVideoFrames - q0.totalVideoFrames;
                }
                resolve({
                  visibleEvents: window.__TEST_VIS_PROBE__.visibleEvents,
                  errorsMs,
                  sources,
                  firstMediaTimeS,
                  diag
                });
              } else {
                v.requestVideoFrameCallback(onPresented);
              }
            }
            v.requestVideoFrameCallback(onPresented);
          });
        })()`,
        false
      );

      // Resume via REAL UI Play button
      await clickElementCenter(harness, '[data-testid="vac-transport-play"]');
      const postData = await harness.evaluate<{ visibleEvents: number; errorsMs: number[]; sources: string[]; firstMediaTimeS: number; diag?: Record<string, unknown> }>(
        `window.__TEST_RVFC_PROMISE__`,
        true,
        12000
      );

      nativeHiddenEvents = endHidden.hiddenEvents;
      nativeVisibleEvents = postData.visibleEvents;
      const errors = postData.errorsMs || [];
      postRecoverySampleCount = errors.length;
      const sources = postData.sources || [];
      audioClockSource = sources.length > 0 ? sources[sources.length - 1] : '';
      allAudioSourcesValid =
        sources.length >= 60 && sources.every((s) => s === 'AUDIO_CONTEXT_OUTPUT_TIMESTAMP');
      firstSampledMediaTimeS =
        typeof postData.firstMediaTimeS === 'number' ? +postData.firstMediaTimeS.toFixed(4) : -1;

      recoveryDiag = { errorsMs: errors, ...(postData.diag ?? {}) };
      const traceRes = validateRecoveryTrace(errors);
      recoveryFrames = traceRes.recoveryFrames;
      postRecoveryMaxAbsErrorMs = traceRes.postRecoveryMaxAbsErrorMs;
      hasPhysicalVariance = traceRes.hasPhysicalVariance;

      if (!traceRes.passed || !allAudioSourcesValid || firstSampledMediaTimeS < 4.98 || firstSampledMediaTimeS > 5.035 || !frozenRoiIdentityValid) {
        console.warn('[TC-SYNC-03-DIAG] firstMediaS:', firstSampledMediaTimeS, 'first8:', errors.slice(0, 8).map((e) => +e.toFixed(3)), 'top3:', [...errors].sort((a, b) => b - a).slice(0, 3).map((e) => +e.toFixed(3)), 'frozenMad:', frozenCanvasMad, 'roiMad(299/300/301):', `${frozenRoiMad299}/${frozenRoiMad300}/${frozenRoiMad301}`, 'allAudioValid:', allAudioSourcesValid, 'src:', audioClockSource);
      }
    }
  } catch (err: any) {
    failureReason = `TC-SYNC-03 real CDP rVFC execution error: ${err.message}`;
  } finally {
    if (harness) {
      await harness.closeAsync();
    }
    if (studio) {
      await studio.stop();
    }
  }

  const passed =
    !failureReason &&
    freezeF299Rejected &&
    freezeF301Rejected &&
    frozenF299PixelsRejected &&
    frozenF301PixelsRejected &&
    frozenWrongPixelsRejected &&
    overshootErrorRejected &&
    nativeHiddenEvents >= 1 &&
    nativeVisibleEvents >= 1 &&
    frozenStrictlyAt300 &&
    frozenCanvasPixelsValid &&
    frozenRoiIdentityValid &&
    bogusSamplesWhileHidden === 0 &&
    allAudioSourcesValid &&
    firstSampledMediaTimeS >= 4.98 &&
    firstSampledMediaTimeS <= 5.035 &&
    audioClockSource === 'AUDIO_CONTEXT_OUTPUT_TIMESTAMP' &&
    recoveryFrames >= 1 &&
    recoveryFrames <= MAX_RECOVERY_FRAMES_BUDGET &&
    postRecoverySampleCount >= 60 &&
    postRecoveryMaxAbsErrorMs >= 0 &&
    postRecoveryMaxAbsErrorMs < MAX_POST_RECOVERY_ERROR_MS_BUDGET &&
    hasPhysicalVariance;

  if (!passed && !failureReason) {
    failureReason = `TC-SYNC-03 assertion failed: hidden=${nativeHiddenEvents}, visible=${nativeVisibleEvents}, frozen@300=${frozenStrictlyAt300} (clk=${frozenClockFrame}, vid=${frozenVideoFrame}, cvs=${frozenCanvasFrame}, mad=${frozenCanvasMad}, roi=${frozenRoiMad300} vs ${frozenRoiMad299}/${frozenRoiMad301}), bogus=${bogusSamplesWhileHidden}, allAudioValid=${allAudioSourcesValid}, firstMediaS=${firstSampledMediaTimeS}, recoveryFrames=${recoveryFrames}, maxErr=${postRecoveryMaxAbsErrorMs}ms, variance=${hasPhysicalVariance}`;
  }

  const summary: VisibilityThrottleSummary = {
    testCaseId: 'TC-SYNC-03',
    standard: 'ISO/IEC/IEEE 29148:2018 (PRD v2.1.2 §8.2 Use Case 5)',
    evaluatedAt: new Date().toISOString(),
    driver: 'CHROME_CDP_REAL_WINDOW_VISIBILITY_AND_AUDIO_OUTPUT_TIMESTAMP_RVFC',
    freezeTargetFrame: FREEZE_TARGET_FRAME,
    hiddenDurationMs: HIDDEN_DURATION_MS,
    maxRecoveryFramesBudget: MAX_RECOVERY_FRAMES_BUDGET,
    maxPostRecoveryErrorMsBudget: MAX_POST_RECOVERY_ERROR_MS_BUDGET,
    metrics: {
      nativeHiddenEvents,
      nativeVisibleEvents,
      frozenClockFrame,
      frozenVideoFrame,
      frozenCanvasFrame,
      frozenStrictlyAt300,
      frozenCanvasMad,
      frozenCanvasPixelsValid,
      frozenRoiMad299,
      frozenRoiMad300,
      frozenRoiMad301,
      frozenRoiIdentityValid,
      freezeF299Rejected,
      freezeF301Rejected,
      frozenF299PixelsRejected,
      frozenF301PixelsRejected,
      frozenWrongPixelsRejected,
      overshootErrorRejected,
      audioClockSource,
      allAudioSourcesValid,
      firstSampledMediaTimeS,
      bogusSamplesWhileHidden,
      recoveryFrames,
      postRecoveryMaxAbsErrorMs,
      postRecoverySampleCount,
      hasPhysicalVariance
    },
    verdict: passed ? 'PASSED' : 'FAILED',
    failureReason,
    diagnostics: recoveryDiag
  };

  const outDirs = [
    path.resolve(__dirname, '..', '..', 'tests', 'm1_3_gate'),
    path.resolve(__dirname, 'm1_3_gate')
  ];
  for (const dir of outDirs) {
    if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(path.join(dir, 'visibility_throttle_summary.json'), JSON.stringify(summary, null, 2), 'utf-8');
  }

  console.log(`\n[TC-SYNC-03 METRICS (STRICT F300 + AUDIO_OUTPUT_TIMESTAMP rVFC)]`);
  console.log(`  -> Native visibilitychange : hidden=${nativeHiddenEvents}, visible=${nativeVisibleEvents}`);
  console.log(`  -> Strict === F300 Freeze  : ${frozenStrictlyAt300} (clk=${frozenClockFrame}, vid=${frozenVideoFrame}, cvs=${frozenCanvasFrame} | fullMAD=${frozenCanvasMad} | roiMAD=${frozenRoiMad300} vs ${frozenRoiMad299}/${frozenRoiMad301})`);
  console.log(`  -> Negative Controls       : F299=${freezeF299Rejected}, F301=${freezeF301Rejected}, Px299=${frozenF299PixelsRejected}, Px301=${frozenF301PixelsRejected}, WrongPx=${frozenWrongPixelsRejected}, >8ms=${overshootErrorRejected}`);
  console.log(`  -> Bogus Hidden Samples    : ${bogusSamplesWhileHidden} (target=0) | AudioSrc=${audioClockSource} (all60=${allAudioSourcesValid}) | t0=${firstSampledMediaTimeS}s`);
  console.log(`  -> rVFC Recovery / |e|max  : ${recoveryFrames}f (<= ${MAX_RECOVERY_FRAMES_BUDGET}) | ${postRecoveryMaxAbsErrorMs} ms (< ${MAX_POST_RECOVERY_ERROR_MS_BUDGET}ms | variance=${hasPhysicalVariance})`);
  console.log(`\nTC-SYNC-03 VERDICT: ${summary.verdict} ${failureReason ? `(${failureReason})` : ''}`);

  return summary;
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  runVisibilityThrottleBenchmark()
    .then((s) => {
      if (s.verdict !== 'PASSED') process.exit(1);
    })
    .catch((err) => {
      console.error('[TC-SYNC-03-FATAL]', err);
      process.exit(1);
    });
}
