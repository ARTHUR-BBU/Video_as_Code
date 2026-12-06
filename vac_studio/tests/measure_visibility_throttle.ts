/**
 * Video-as-Code Studio - M1.3 Background Tab Throttling Debounce & Visibility Recovery Benchmark
 * Standard: ISO/IEC/IEEE 29148:2018 | PRD v2.1.2 §8.2 Use Case 5 (TC-SYNC-03)
 *
 * REAL CHROME CDP TAB-SWITCHING CONTRACT (Eve M1.3 Skeleton Audit Remediation):
 * 1. 严禁纯 Node 喂假 tick：必须通过 ChromeCdpHarness(9230, { enableBackgroundThrottling: true }) 启动真 Chrome
 *    （不带 --disable-background-timer-throttling / --disable-renderer-backgrounding / --disable-backgrounding-occluded-windows）；
 * 2. 真实标签页切换：通过 CDP Target.createTarget + Target.activateTarget 切到新标签页触发真实后台降频，停留 3000ms 后切回；
 * 3. 测试独立注入监听：由测试向页面注入独立 document.addEventListener('visibilitychange') 探针记录真实 hidden/visible 事件；
 * 4. 独立冻结与防假样本校验：切后台后主时钟必须转为 PAUSED 且帧号在 3000ms 内零推进，后台期间采样队列增长 === 0；
 * 5. 切回前台恢复校验：切回前台恢复播放后，测试独立采样 60 帧真实误差 e(t)，<= 2 帧内恢复 |e(t)| < 8.0ms 且具物理方差。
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
  driver: 'CHROME_CDP_REAL_TAB_SWITCH_THROTTLED';
  freezeTargetFrame: number;
  hiddenDurationMs: number;
  maxRecoveryFramesBudget: number;
  maxPostRecoveryErrorMsBudget: number;
  metrics: {
    nativeHiddenEvents: number;
    nativeVisibleEvents: number;
    frozenDuringHiddenWindow: boolean;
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
const HIDDEN_DURATION_MS = 3000;
const MAX_RECOVERY_FRAMES_BUDGET = 2;
const MAX_POST_RECOVERY_ERROR_MS_BUDGET = 8.0;

export async function runVisibilityThrottleBenchmark(): Promise<VisibilityThrottleSummary> {
  console.log('\n' + '='.repeat(80));
  console.log('M1.3 GATE (C2): BACKGROUND TAB THROTTLING & VISIBILITY RECOVERY (TC-SYNC-03)');
  console.log(`Criteria: Real CDP Tab Switch @F${FREEZE_TARGET_FRAME} | 3000ms hidden | 0 bogus samples | Recover |e(t)| < ${MAX_POST_RECOVERY_ERROR_MS_BUDGET}ms within <= ${MAX_RECOVERY_FRAMES_BUDGET} frames`);
  console.log('='.repeat(80));

  let nativeHiddenEvents = -1;
  let nativeVisibleEvents = -1;
  let frozenDuringHiddenWindow = false;
  let bogusSamplesWhileHidden = -1;
  let recoveryFrames = -1;
  let postRecoveryMaxAbsErrorMs = -1;
  let postRecoverySampleCount = 0;
  let hasPhysicalVariance = false;
  let failureReason: string | undefined;

  let studio: StudioInstance | null = null;
  let harness: ChromeCdpHarness | null = null;

  try {
    // Skeleton existence gate: fails honestly before src/sync/visibilityGuard.ts is implemented (no Chrome needed in skeleton audit)
    const mod = await import('../src/sync/visibilityGuard.js').catch(() => null);
    if (!mod || typeof mod.createVisibilityGuard !== 'function') {
      failureReason = 'SKELETON_AUDIT_MODE: M1.3 visibilityGuard (src/sync/visibilityGuard.ts) not yet implemented';
    } else {
      let viewportUrl = 'http://127.0.0.1:8848';
      try {
        const res = await fetch(viewportUrl);
        if (!res.ok) throw new Error('NOT_RUNNING');
      } catch {
        studio = await launchStudio({ viewportPort: 8848, daemonStartPort: 9720 });
        viewportUrl = studio.viewportUrl;
      }

      // Launch Chrome WITH background throttling enabled for real tab-switch visibilitychange testing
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
          typeof window.__VAC_START_PLAYBACK_AT_FRAME__ === 'function' &&
          typeof window.__VAC_RESUME_PLAYBACK__ === 'function'
        )`,
        15000
      );

      // Install test-owned independent visibilitychange observer inside page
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

      // Start 60fps dual-stream playback at F300 (5.0s)
      await harness.evaluate(`window.__VAC_START_PLAYBACK_AT_FRAME__(${FREEZE_TARGET_FRAME})`, true, 10000);
      await new Promise((r) => setTimeout(r, 16));

      // Real Chrome CDP background visibility transition (window minimize + tab switch triggers native document.hidden=true in --headless=new)
      await harness.setWindowState('minimized');
      await harness.waitForCondition(`document.hidden === true`, 2000, 10);
      const bgTabId = await harness.createTab('about:blank');
      await harness.activateTab(bgTabId);

      const beforeHidden = await harness.evaluate<{ sampleCount: number; frame: number }>(
        `({
          sampleCount: Array.isArray(window.__VAC_TELEMETRY_SAMPLES__) ? window.__VAC_TELEMETRY_SAMPLES__.length : -1,
          frame: Number(window.__VAC_GET_REMOTION_CURRENT_FRAME__())
        })`
      );

      // Sample mid-hidden state after 300ms, then wait remaining 2700ms (total 3000ms hidden)
      await new Promise((r) => setTimeout(r, 300));
      const midHiddenFrame = await harness.evaluate<number>(`Number(window.__VAC_GET_REMOTION_CURRENT_FRAME__())`);
      await new Promise((r) => setTimeout(r, HIDDEN_DURATION_MS - 300));

      const endHidden = await harness.evaluate<{
        clockState: string;
        frame: number;
        sampleCount: number;
        hiddenEvents: number;
      }>(
        `({
          clockState: String(window.__VAC_GET_MASTER_CLOCK_STATE__()),
          frame: Number(window.__VAC_GET_REMOTION_CURRENT_FRAME__()),
          sampleCount: Array.isArray(window.__VAC_TELEMETRY_SAMPLES__) ? window.__VAC_TELEMETRY_SAMPLES__.length : -1,
          hiddenEvents: window.__TEST_VIS_PROBE__.hiddenEvents
        })`
      );

      frozenDuringHiddenWindow =
        endHidden.clockState === 'PAUSED' &&
        endHidden.frame === midHiddenFrame &&
        endHidden.frame >= FREEZE_TARGET_FRAME &&
        endHidden.frame <= FREEZE_TARGET_FRAME + 10 &&
        beforeHidden.frame >= FREEZE_TARGET_FRAME;

      bogusSamplesWhileHidden =
        beforeHidden.sampleCount >= 0 && endHidden.sampleCount >= 0
          ? endHidden.sampleCount - beforeHidden.sampleCount
          : -1;

      // Switch back to Studio window/tab (foreground) and close background tab
      await harness.setWindowState('normal');
      await harness.activateTab(harness.targetId);
      await harness.closeTab(bgTabId);
      await new Promise((r) => setTimeout(r, 150));

      // Resume playback and independently sample 60 consecutive rAF frames
      const postSamples = await harness.evaluate<{ visibleEvents: number; errorsMs: number[] }>(
        `(async () => {
          await window.__VAC_RESUME_PLAYBACK__();
          const errorsMs = [];
          await new Promise((resolve) => {
            function tick() {
              const playerFrame = Number(window.__VAC_GET_REMOTION_CURRENT_FRAME__());
              const audioTimeS = Number(window.__VAC_GET_MASTER_CLOCK_TIME_S__());
              const videoTimeMs = (playerFrame / 60) * 1000;
              const audioTimeMs = audioTimeS * 1000;
              errorsMs.push(Math.abs(videoTimeMs - audioTimeMs));
              if (errorsMs.length >= 60) {
                resolve();
              } else {
                requestAnimationFrame(tick);
              }
            }
            requestAnimationFrame(tick);
          });
          return {
            visibleEvents: window.__TEST_VIS_PROBE__.visibleEvents,
            errorsMs
          };
        })()`,
        true,
        15000
      );

      nativeHiddenEvents = endHidden.hiddenEvents;
      nativeVisibleEvents = postSamples.visibleEvents;
      const errors = postSamples.errorsMs || [];
      postRecoverySampleCount = errors.length;

      // Find first frame (1-based) from which all remaining frames stay < 8.0ms
      let firstRecovered = -1;
      for (let i = 0; i < errors.length; i++) {
        const restAllOk = errors.slice(i).every((e) => e < MAX_POST_RECOVERY_ERROR_MS_BUDGET);
        if (restAllOk) {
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
    }
  } catch (err: any) {
    failureReason = `TC-SYNC-03 CDP tab-switch execution error: ${err.message}`;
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
    frozenDuringHiddenWindow &&
    bogusSamplesWhileHidden === 0 &&
    recoveryFrames >= 1 &&
    recoveryFrames <= MAX_RECOVERY_FRAMES_BUDGET &&
    postRecoverySampleCount >= 60 &&
    postRecoveryMaxAbsErrorMs >= 0 &&
    postRecoveryMaxAbsErrorMs < MAX_POST_RECOVERY_ERROR_MS_BUDGET &&
    hasPhysicalVariance;

  if (!passed && !failureReason) {
    failureReason = `TC-SYNC-03 assertion failed: hiddenEv=${nativeHiddenEvents}, visibleEv=${nativeVisibleEvents}, frozen=${frozenDuringHiddenWindow}, bogus=${bogusSamplesWhileHidden}, recoveryFrames=${recoveryFrames}, maxErr=${postRecoveryMaxAbsErrorMs}ms, variance=${hasPhysicalVariance}`;
  }

  const summary: VisibilityThrottleSummary = {
    testCaseId: 'TC-SYNC-03',
    standard: 'ISO/IEC/IEEE 29148:2018 (PRD v2.1.2 §8.2 Use Case 5)',
    evaluatedAt: new Date().toISOString(),
    driver: 'CHROME_CDP_REAL_TAB_SWITCH_THROTTLED',
    freezeTargetFrame: FREEZE_TARGET_FRAME,
    hiddenDurationMs: HIDDEN_DURATION_MS,
    maxRecoveryFramesBudget: MAX_RECOVERY_FRAMES_BUDGET,
    maxPostRecoveryErrorMsBudget: MAX_POST_RECOVERY_ERROR_MS_BUDGET,
    metrics: {
      nativeHiddenEvents,
      nativeVisibleEvents,
      frozenDuringHiddenWindow,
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

  console.log(`\n[TC-SYNC-03 METRICS (REAL CHROME CDP TAB SWITCH)]`);
  console.log(`  -> Native visibilitychange : hidden=${nativeHiddenEvents}, visible=${nativeVisibleEvents}`);
  console.log(`  -> Frozen During 3s Hidden : ${frozenDuringHiddenWindow}`);
  console.log(`  -> Bogus Hidden Samples    : ${bogusSamplesWhileHidden} (target=0)`);
  console.log(`  -> Recovery Frames         : ${recoveryFrames} (budget <= ${MAX_RECOVERY_FRAMES_BUDGET})`);
  console.log(`  -> Post-Recovery |e(t)|max : ${postRecoveryMaxAbsErrorMs} ms (budget < ${MAX_POST_RECOVERY_ERROR_MS_BUDGET}ms | variance=${hasPhysicalVariance})`);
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
