/**
 * Video-as-Code Studio - M1.3 Background Tab Throttling Debounce & Visibility Recovery Benchmark
 * Standard: ISO/IEC/IEEE 29148:2018 | PRD v2.1.2 §8.2 Use Case 5 (TC-SYNC-03)
 *
 * SPECIFICATION (TC-SYNC-03 验收条款):
 * 1. 系统正在执行 60fps 实时双流锁相播放；
 * 2. 第 5.0 秒（F300）触发页面后台隐藏（visibilitychange -> hidden = true），持续 3 秒；
 * 3. 进入后台瞬间，主时钟与视频同时自动冻结在 F300；
 * 4. 后台期间采样队列挂起，未产生由于 rAF/rVFC 降频导致的无意义假性误差样本（bogusSamplesWhileHidden === 0）；
 * 5. 切回前台瞬间完成时钟基线微重置校准，恢复播放后 <= 2 帧内相位误差恢复至 |e(t)| < 8.0ms。
 */

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

export interface VisibilityThrottleSummary {
  testCaseId: 'TC-SYNC-03';
  standard: 'ISO/IEC/IEEE 29148:2018 (PRD v2.1.2 §8.2 Use Case 5)';
  evaluatedAt: string;
  freezeTargetFrame: number;
  hiddenDurationMs: number;
  maxRecoveryFramesBudget: number;
  maxPostRecoveryErrorMsBudget: number;
  metrics: {
    frozenAtFrame300: boolean;
    bogusSamplesWhileHidden: number;
    recoveryFrames: number;
    postRecoveryMaxAbsErrorMs: number;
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
  console.log(`Criteria: Freeze@F${FREEZE_TARGET_FRAME} | 0 bogus samples while hidden | Recover |e(t)| < ${MAX_POST_RECOVERY_ERROR_MS_BUDGET}ms within <= ${MAX_RECOVERY_FRAMES_BUDGET} frames`);
  console.log('='.repeat(80));

  let frozenAtFrame300 = false;
  let bogusSamplesWhileHidden = -1;
  let recoveryFrames = -1;
  let postRecoveryMaxAbsErrorMs = -1;
  let failureReason: string | undefined;

  try {
    const mod = await import('../src/sync/visibilityGuard.js').catch(() => null);
    if (!mod || typeof mod.createVisibilityGuard !== 'function') {
      failureReason = 'SKELETON_AUDIT_MODE: M1.3 visibilityGuard (src/sync/visibilityGuard.ts) not yet implemented';
    } else {
      const guard = mod.createVisibilityGuard({ fps: 60 });
      await guard.startPlaybackAtFrame(FREEZE_TARGET_FRAME);

      const hiddenState = guard.onVisibilityChange(true);
      const samplesBeforeHidden = guard.getTelemetrySampleCount();

      // Simulate 3s of throttled background ticks (+1000ms, +2000ms, +3000ms)
      for (const elapsedMs of [1000, 2000, 3000]) {
        guard.onThrottledBackgroundTick(elapsedMs);
      }

      const samplesAfterHidden = guard.getTelemetrySampleCount();
      bogusSamplesWhileHidden = samplesAfterHidden - samplesBeforeHidden;
      frozenAtFrame300 =
        hiddenState?.frozen === true &&
        hiddenState?.clockFrame === FREEZE_TARGET_FRAME &&
        hiddenState?.videoFrame === FREEZE_TARGET_FRAME &&
        guard.getCurrentFrame() === FREEZE_TARGET_FRAME;

      const resumeResult = await guard.onVisibilityChange(false);
      recoveryFrames = typeof resumeResult?.recoveryFrames === 'number' ? resumeResult.recoveryFrames : -1;
      postRecoveryMaxAbsErrorMs = typeof resumeResult?.postRecoveryMaxAbsErrorMs === 'number'
        ? +resumeResult.postRecoveryMaxAbsErrorMs.toFixed(4)
        : -1;
    }
  } catch (err: any) {
    failureReason = `Visibility guard execution error: ${err.message}`;
  }

  const passed =
    !failureReason &&
    frozenAtFrame300 &&
    bogusSamplesWhileHidden === 0 &&
    recoveryFrames >= 0 &&
    recoveryFrames <= MAX_RECOVERY_FRAMES_BUDGET &&
    postRecoveryMaxAbsErrorMs >= 0 &&
    postRecoveryMaxAbsErrorMs < MAX_POST_RECOVERY_ERROR_MS_BUDGET;

  if (!passed && !failureReason) {
    failureReason = `TC-SYNC-03 assertion failed: frozenAt300=${frozenAtFrame300}, bogus=${bogusSamplesWhileHidden}, recoveryFrames=${recoveryFrames}, maxErr=${postRecoveryMaxAbsErrorMs}ms`;
  }

  const summary: VisibilityThrottleSummary = {
    testCaseId: 'TC-SYNC-03',
    standard: 'ISO/IEC/IEEE 29148:2018 (PRD v2.1.2 §8.2 Use Case 5)',
    evaluatedAt: new Date().toISOString(),
    freezeTargetFrame: FREEZE_TARGET_FRAME,
    hiddenDurationMs: HIDDEN_DURATION_MS,
    maxRecoveryFramesBudget: MAX_RECOVERY_FRAMES_BUDGET,
    maxPostRecoveryErrorMsBudget: MAX_POST_RECOVERY_ERROR_MS_BUDGET,
    metrics: {
      frozenAtFrame300,
      bogusSamplesWhileHidden,
      recoveryFrames,
      postRecoveryMaxAbsErrorMs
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

  console.log(`\n[TC-SYNC-03 METRICS]`);
  console.log(`  -> Auto-Frozen @ F300      : ${frozenAtFrame300}`);
  console.log(`  -> Bogus Hidden Samples    : ${bogusSamplesWhileHidden} (target=0)`);
  console.log(`  -> Recovery Frames         : ${recoveryFrames} (budget <= ${MAX_RECOVERY_FRAMES_BUDGET})`);
  console.log(`  -> Post-Recovery |e(t)|max : ${postRecoveryMaxAbsErrorMs} ms (budget < ${MAX_POST_RECOVERY_ERROR_MS_BUDGET}ms)`);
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
