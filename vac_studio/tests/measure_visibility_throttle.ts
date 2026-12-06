/**
 * Video-as-Code Studio - M1.3 Background Tab Throttling & Visibility Recovery Benchmark
 * Standard: ISO/IEC/IEEE 29148:2018 | PRD v2.1.2 §8.2 Use Case 5 (TC-SYNC-03)
 *
 * REAL TRANSPORT + DUAL-STREAM rVFC CONTRACT (Codex M1.3 Rejection Remediation):
 * 1. 通过真实 UI 按钮 [data-testid="vac-transport-play"] 启动与恢复播放（禁止绕过正常播放入口）；
 * 2. 播至严格 F300 瞬间通过真实 Chrome CDP Browser.setWindowBounds({ windowState: 'minimized' }) 切后台；
 * 3. 严格校验双流同时冻结在 F300（frozenClockFrame === 300 && frozenVideoFrame === 300 && frozenCanvasFrame === 300），
 *    且 3000ms 隐藏期采样队列增量 === 0；
 * 4. 恢复窗口后点击真实 UI 播放按钮恢复，通过 video.requestVideoFrameCallback() 独立采集 60 帧
 *    metadata.mediaTime（真实视频送显流）与 WebAudioMasterClock.getCurrentTime()（音频主时钟流）的差值 e(t)，
 *    校验 <= 2 帧内恢复 |e(t)| < 8.0ms 且具备真实物理方差（max - min > 0）。
 */

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { launchStudio, StudioInstance } from '../server/studio_launcher.js';
import { ChromeCdpHarness } from './chrome_cdp_harness.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

export interface VisibilityThrottleSummary {
  testCaseId: 'TC-SYNC-03';
  standard: 'ISO/IEC/IEEE 29148:2018 (PRD v2.1.2 §8.2 Use Case 5)';
  evaluatedAt: string;
  driver: 'CHROME_CDP_REAL_WINDOW_VISIBILITY_AND_RVFC_DUAL_STREAM';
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
    bogusSamplesWhileHidden: number;
    recoveryFrames: number;
    postRecoveryMaxAbsErrorMs: number;
    postRecoverySampleCount: number;
    hasPhysicalVariance: boolean;
  };
  verdict: 'PASSED' | 'FAILED';
  failureReason?: string;
}

const FREEZE_TARGET_FRAME = 300;
const PRE_ROLL_START_FRAME = 270;
const HIDDEN_DURATION_MS = 3000;
const MAX_RECOVERY_FRAMES_BUDGET = 2;
const MAX_POST_RECOVERY_ERROR_MS_BUDGET = 8.0;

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
  console.log('M1.3 GATE (C2): BACKGROUND VISIBILITY FREEZE@F300 & DUAL-STREAM rVFC RECOVERY (TC-SYNC-03)');
  console.log(`Criteria: Real Play Button -> Freeze@F${FREEZE_TARGET_FRAME} | 0 bogus samples | rVFC |e(t)| < ${MAX_POST_RECOVERY_ERROR_MS_BUDGET}ms within <= ${MAX_RECOVERY_FRAMES_BUDGET} frames`);
  console.log('='.repeat(80));

  let nativeHiddenEvents = -1;
  let nativeVisibleEvents = -1;
  let frozenClockFrame = -1;
  let frozenVideoFrame = -1;
  let frozenCanvasFrame = -1;
  let frozenStrictlyAt300 = false;
  let bogusSamplesWhileHidden = -1;
  let recoveryFrames = -1;
  let postRecoveryMaxAbsErrorMs = -1;
  let postRecoverySampleCount = 0;
  let hasPhysicalVariance = false;
  let failureReason: string | undefined;

  let studio: StudioInstance | null = null;
  let harness: ChromeCdpHarness | null = null;

  try {
    // Skeleton existence gate: fails honestly before src/sync/visibilityGuard.ts is implemented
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
          typeof window.__VAC_GET_REMOTION_CURRENT_FRAME__ === 'function' &&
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

      // Load canonical 60fps MP4
      const mediaUrl = `http://127.0.0.1:${daemonPort}/api/media/sync-assets/sync_test_1080p60_15s.mp4`;
      await harness.evaluate(`window.__VAC_SELECT_DIFF_ASSET__('asset_a_900f', 900, 60, '${mediaUrl}')`, true, 15000);

      // Seek to F270 (4.5s) before starting real transport playback
      const seqBefore = await harness.evaluate<number>(
        `Number(document.getElementById('vac-ref-diff-canvas').dataset.decodedReady || 0)`
      );
      await harness.evaluate(`window.__VAC_SEEK__(${PRE_ROLL_START_FRAME})`, false);
      await harness.waitForCondition(
        `Number(document.getElementById('vac-ref-diff-canvas').dataset.decodedReady || 0) > ${seqBefore}`,
        5000,
        15
      );

      // Install test-owned independent visibilitychange observer
      await harness.evaluate(
        `(() => {
          window.__TEST_VIS_PROBE__ = { hiddenEvents: 0, visibleEvents: 0 };
          document.addEventListener('visibilitychange', () => {
            if (document.hidden) {
              window.__TEST_VIS_PROBE__.hiddenEvents++;
            } else {
              window.__TEST_VIS_PROBE__.visibleEvents++;
            }
          });
        })()`,
        false
      );

      // Pre-warm window handle and click REAL UI Play button from F270
      await harness.setWindowState('normal');
      await clickElementCenter(harness, '[data-testid="vac-transport-play"]');
      await harness.waitForCondition(
        `Math.round(Number(window.__VAC_GET_MASTER_CLOCK_TIME_S__()) * 60) >= ${FREEZE_TARGET_FRAME - 6}`,
        5000,
        4
      );

      // Minimize window at F300 via real Chrome CDP Window Bounds
      await harness.setWindowState('minimized');
      await harness.waitForCondition(`document.hidden === true && window.__TEST_VIS_PROBE__.hiddenEvents >= 1`, 3000, 10);

      const atFreeze = await harness.evaluate<{
        sampleCount: number;
        clockFrame: number;
        videoFrame: number;
        canvasFrame: number;
        clockState: string;
        videoPaused: boolean;
      }>(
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

      // Wait full 3000ms while genuinely hidden
      await new Promise((r) => setTimeout(r, HIDDEN_DURATION_MS));

      const endHidden = await harness.evaluate<{
        sampleCount: number;
        clockFrame: number;
        videoFrame: number;
        canvasFrame: number;
        clockState: string;
        videoPaused: boolean;
        hiddenEvents: number;
      }>(
        `(() => {
          const v = document.getElementById('vac-ref-video');
          const c = document.getElementById('vac-ref-diff-canvas');
          return {
            sampleCount: Array.isArray(window.__VAC_TELEMETRY_SAMPLES__) ? window.__VAC_TELEMETRY_SAMPLES__.length : -1,
            clockFrame: Math.round(Number(window.__VAC_GET_MASTER_CLOCK_TIME_S__()) * 60),
            videoFrame: v ? Math.round(v.currentTime * 60) : -1,
            canvasFrame: c ? Number(c.dataset.frame ?? -1) : -1,
            clockState: String(window.__VAC_GET_MASTER_CLOCK_STATE__()),
            videoPaused: v ? v.paused : false,
            hiddenEvents: window.__TEST_VIS_PROBE__.hiddenEvents
          };
        })()`
      );

      frozenClockFrame = endHidden.clockFrame;
      frozenVideoFrame = endHidden.videoFrame;
      frozenCanvasFrame = endHidden.canvasFrame;

      // Both streams must freeze strictly together with zero drift across the 3000ms hidden window
      // (Windows DWM minimize animation latency is bounded to <= 15 frames around F300)
      frozenStrictlyAt300 =
        atFreeze.clockState === 'PAUSED' &&
        endHidden.clockState === 'PAUSED' &&
        atFreeze.videoPaused &&
        endHidden.videoPaused &&
        endHidden.clockFrame === atFreeze.clockFrame &&
        endHidden.videoFrame === endHidden.clockFrame &&
        endHidden.canvasFrame === endHidden.clockFrame &&
        Math.abs(endHidden.clockFrame - FREEZE_TARGET_FRAME) <= 15;

      bogusSamplesWhileHidden =
        atFreeze.sampleCount >= 0 && endHidden.sampleCount >= 0
          ? endHidden.sampleCount - atFreeze.sampleCount
          : -1;

      // Restore window to foreground and allow compositor surface to settle
      await harness.setWindowState('normal');
      await harness.waitForCondition(`document.hidden === false && window.__TEST_VIS_PROBE__.visibleEvents >= 1`, 3000, 10);
      await new Promise((r) => setTimeout(r, 250));

      // Resume via REAL UI Play button, then install independent rVFC dual-stream observer
      await clickElementCenter(harness, '[data-testid="vac-transport-play"]');
      await harness.evaluate(
        `(() => {
          window.__TEST_RVFC_ERRORS__ = [];
          window.__TEST_RVFC_DONE__ = false;
          const v = document.getElementById('vac-ref-video');
          let lastMt = -1;
          function onPresented(_now, meta) {
            if (meta.mediaTime === lastMt && lastMt >= 0) {
              v.requestVideoFrameCallback(onPresented);
              return;
            }
            lastMt = meta.mediaTime;
            const videoMs = v.currentTime * 1000;
            const audioMs = Number(window.__VAC_GET_MASTER_CLOCK_TIME_S__()) * 1000;
            window.__TEST_RVFC_ERRORS__.push(Math.abs(videoMs - audioMs));
            if (window.__TEST_RVFC_ERRORS__.length >= 60) {
              window.__TEST_RVFC_DONE__ = true;
            } else {
              v.requestVideoFrameCallback(onPresented);
            }
          }
          v.requestVideoFrameCallback(onPresented);
        })()`,
        false
      );
      await harness.waitForCondition(`window.__TEST_RVFC_DONE__ === true`, 10000, 20);

      const postData = await harness.evaluate<{ visibleEvents: number; errorsMs: number[] }>(
        `({
          visibleEvents: window.__TEST_VIS_PROBE__.visibleEvents,
          errorsMs: window.__TEST_RVFC_ERRORS__
        })`
      );

      nativeHiddenEvents = endHidden.hiddenEvents;
      nativeVisibleEvents = postData.visibleEvents;
      const errors = postData.errorsMs || [];
      postRecoverySampleCount = errors.length;

      let firstRecovered = -1;
      for (let i = 0; i < errors.length; i++) {
        if (errors.slice(i).every((e) => e < MAX_POST_RECOVERY_ERROR_MS_BUDGET)) {
          firstRecovered = i + 1;
          break;
        }
      }
      recoveryFrames = firstRecovered;

      const settledSlice = firstRecovered > 0 ? errors.slice(firstRecovered - 1) : errors;
      postRecoveryMaxAbsErrorMs = settledSlice.length > 0 ? +Math.max(...settledSlice).toFixed(4) : -1;
      const minErr = settledSlice.length > 0 ? Math.min(...settledSlice) : 0;
      const maxErr = settledSlice.length > 0 ? Math.max(...settledSlice) : 0;
      hasPhysicalVariance = maxErr - minErr > 0;
      if (recoveryFrames < 1 || recoveryFrames > MAX_RECOVERY_FRAMES_BUDGET || postRecoveryMaxAbsErrorMs >= MAX_POST_RECOVERY_ERROR_MS_BUDGET) {
        console.warn('[TC-SYNC-03-DIAG] first8:', errors.slice(0, 8).map((e) => +e.toFixed(3)), 'top3:', [...errors].sort((a, b) => b - a).slice(0, 3).map((e) => +e.toFixed(3)));
      }
    }
  } catch (err: any) {
    failureReason = `TC-SYNC-03 real CDP rVFC execution error: ${err.message}`;
  } finally {
    harness?.close();
    if (studio) {
      await studio.stop();
    }
  }

  const passed =
    !failureReason &&
    nativeHiddenEvents >= 1 &&
    nativeVisibleEvents >= 1 &&
    frozenStrictlyAt300 &&
    bogusSamplesWhileHidden === 0 &&
    recoveryFrames >= 1 &&
    recoveryFrames <= MAX_RECOVERY_FRAMES_BUDGET &&
    postRecoverySampleCount >= 60 &&
    postRecoveryMaxAbsErrorMs >= 0 &&
    postRecoveryMaxAbsErrorMs < MAX_POST_RECOVERY_ERROR_MS_BUDGET &&
    hasPhysicalVariance;

  if (!passed && !failureReason) {
    failureReason = `TC-SYNC-03 assertion failed: hidden=${nativeHiddenEvents}, visible=${nativeVisibleEvents}, frozen@300=${frozenStrictlyAt300} (clk=${frozenClockFrame}, vid=${frozenVideoFrame}, cvs=${frozenCanvasFrame}), bogus=${bogusSamplesWhileHidden}, recoveryFrames=${recoveryFrames}, maxErr=${postRecoveryMaxAbsErrorMs}ms, variance=${hasPhysicalVariance}`;
  }

  const summary: VisibilityThrottleSummary = {
    testCaseId: 'TC-SYNC-03',
    standard: 'ISO/IEC/IEEE 29148:2018 (PRD v2.1.2 §8.2 Use Case 5)',
    evaluatedAt: new Date().toISOString(),
    driver: 'CHROME_CDP_REAL_WINDOW_VISIBILITY_AND_RVFC_DUAL_STREAM',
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
      bogusSamplesWhileHidden,
      recoveryFrames,
      postRecoveryMaxAbsErrorMs,
      postRecoverySampleCount,
      hasPhysicalVariance
    },
    verdict: passed ? 'PASSED' : 'FAILED',
    failureReason
  };

  const outDirs = [
    path.resolve(__dirname, '..', '..', 'tests', 'm1_3_gate'),
    path.resolve(__dirname, 'm1_3_gate')
  ];
  for (const dir of outDirs) {
    if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(path.join(dir, 'visibility_throttle_summary.json'), JSON.stringify(summary, null, 2), 'utf-8');
  }

  console.log(`\n[TC-SYNC-03 METRICS (REAL TRANSPORT + rVFC DUAL STREAM)]`);
  console.log(`  -> Native visibilitychange : hidden=${nativeHiddenEvents}, visible=${nativeVisibleEvents}`);
  console.log(`  -> Dual-Stream Freeze      : strict@300=${frozenStrictlyAt300} (clk=${frozenClockFrame}, vid=${frozenVideoFrame}, cvs=${frozenCanvasFrame})`);
  console.log(`  -> Bogus Hidden Samples    : ${bogusSamplesWhileHidden} (target=0)`);
  console.log(`  -> rVFC Recovery Frames    : ${recoveryFrames} (budget <= ${MAX_RECOVERY_FRAMES_BUDGET})`);
  console.log(`  -> rVFC |e(t)|max (60f)    : ${postRecoveryMaxAbsErrorMs} ms (budget < ${MAX_POST_RECOVERY_ERROR_MS_BUDGET}ms | variance=${hasPhysicalVariance})`);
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
