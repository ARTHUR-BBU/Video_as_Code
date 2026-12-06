/**
 * Video-as-Code Studio - M1.3 Scrub & Diff Zero-Error Frame Lock Benchmark
 * Standard: ISO/IEC/IEEE 29148:2018 | PRD v2.1.2 §8.2 Use Case 4 (TC-SYNC-02)
 *
 * SPECIFICATION (TC-SYNC-02 验收条款):
 * 1. 给定暂停态，已加载 WebCodecs 参考视频解码器与 Remotion 视口；
 * 2. 快速拖动时间轴游标经历多点跳变 [120, 899, 0, 450] 并在帧 N = 450 (7.500s) 释放；
 * 3. WebCodecs 瞬间解出第 450 帧，Remotion 执行 seekTo(450) 完成首帧渲染；
 * 4. 两流绝对物理时钟时间切片满足 Δt = 0.00ms（零容差）；
 * 5. 独立提取画面烧录时间码识别结果严格等于 '00:00:07:30'，无任何历史帧残留或预测帧混淆。
 */

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

export interface ScrubDiffLockSummary {
  testCaseId: 'TC-SYNC-02';
  standard: 'ISO/IEC/IEEE 29148:2018 (PRD v2.1.2 §8.2 Use Case 4)';
  evaluatedAt: string;
  targetFrame: number;
  expectedTimeS: number;
  expectedTimecode: string;
  scrubSequence: number[];
  metrics: {
    refDecoderFrame: number;
    remotionViewportFrame: number;
    clockDeltaMs: number;
    burnedTimecode: string;
    zeroResidualVerified: boolean;
  };
  verdict: 'PASSED' | 'FAILED';
  failureReason?: string;
}

const FPS = 60;
const TARGET_FRAME = 450;
const EXPECTED_TIME_S = 7.5;
const EXPECTED_TIMECODE = '00:00:07:30';
const SCRUB_SEQUENCE = [120, 899, 0, 450];

/**
 * Independent ground-truth timecode formatter (SMPTE 60fps NDF) computed by the test harness.
 */
function formatExpectedTimecode(frame: number, fps: number): string {
  const ff = frame % fps;
  const totalSec = Math.floor(frame / fps);
  const ss = totalSec % 60;
  const mm = Math.floor(totalSec / 60) % 60;
  const hh = Math.floor(totalSec / 3600);
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${pad(hh)}:${pad(mm)}:${pad(ss)}:${pad(ff)}`;
}

/**
 * Independent ground-truth frame signature so residual/stale-frame buffers cannot masquerade as F450.
 */
function expectedFrameSignature(frame: number): string {
  return `FRAME_SIG_${frame}_${formatExpectedTimecode(frame, FPS)}`;
}

export async function runScrubDiffLockBenchmark(): Promise<ScrubDiffLockSummary> {
  console.log('\n' + '='.repeat(80));
  console.log('M1.3 GATE (C1): SCRUB & DIFF ZERO-ERROR FRAME LOCK (TC-SYNC-02)');
  console.log(`Target: N=${TARGET_FRAME} (${EXPECTED_TIME_S.toFixed(3)}s | ${EXPECTED_TIMECODE}) | Δt === 0.00ms | Zero Residual`);
  console.log('='.repeat(80));

  let refDecoderFrame = -1;
  let remotionViewportFrame = -1;
  let clockDeltaMs = -1;
  let burnedTimecode = '';
  let zeroResidualVerified = false;
  let failureReason: string | undefined;

  try {
    const mod = await import('../src/sync/scrubDiffController.js').catch(() => null);
    if (!mod || typeof mod.createScrubDiffController !== 'function') {
      failureReason = 'SKELETON_AUDIT_MODE: M1.3 scrubDiffController (src/sync/scrubDiffController.ts) not yet implemented';
    } else {
      const controller = mod.createScrubDiffController({ fps: FPS });
      let snapshot: any = null;
      for (const f of SCRUB_SEQUENCE) {
        snapshot = await controller.scrubTo(f);
      }

      refDecoderFrame = typeof snapshot?.refDecoderFrame === 'number' ? snapshot.refDecoderFrame : -1;
      remotionViewportFrame = typeof snapshot?.remotionViewportFrame === 'number' ? snapshot.remotionViewportFrame : -1;
      const refTimeMs = typeof snapshot?.refClockMs === 'number' ? snapshot.refClockMs : NaN;
      const remotionTimeMs = typeof snapshot?.remotionClockMs === 'number' ? snapshot.remotionClockMs : NaN;
      clockDeltaMs = Number.isFinite(refTimeMs) && Number.isFinite(remotionTimeMs)
        ? +Math.abs(refTimeMs - remotionTimeMs).toFixed(4)
        : -1;
      burnedTimecode = typeof snapshot?.burnedTimecode === 'string' ? snapshot.burnedTimecode : '';

      const actualSig = typeof snapshot?.frameSignature === 'string' ? snapshot.frameSignature : '';
      const expectedSig = expectedFrameSignature(TARGET_FRAME);
      const staleSigs = [0, 120, 899].map((f) => expectedFrameSignature(f));
      zeroResidualVerified = actualSig === expectedSig && !staleSigs.includes(actualSig);
    }
  } catch (err: any) {
    failureReason = `Scrub-Diff controller execution error: ${err.message}`;
  }

  const independentTimecode = formatExpectedTimecode(TARGET_FRAME, FPS);
  const passed =
    !failureReason &&
    refDecoderFrame === TARGET_FRAME &&
    remotionViewportFrame === TARGET_FRAME &&
    clockDeltaMs === 0 &&
    burnedTimecode === independentTimecode &&
    zeroResidualVerified;

  if (!passed && !failureReason) {
    failureReason = `TC-SYNC-02 assertion failed: ref=${refDecoderFrame}, remotion=${remotionViewportFrame}, dt=${clockDeltaMs}ms, tc='${burnedTimecode}', zeroResidual=${zeroResidualVerified}`;
  }

  const summary: ScrubDiffLockSummary = {
    testCaseId: 'TC-SYNC-02',
    standard: 'ISO/IEC/IEEE 29148:2018 (PRD v2.1.2 §8.2 Use Case 4)',
    evaluatedAt: new Date().toISOString(),
    targetFrame: TARGET_FRAME,
    expectedTimeS: EXPECTED_TIME_S,
    expectedTimecode: independentTimecode,
    scrubSequence: SCRUB_SEQUENCE,
    metrics: {
      refDecoderFrame,
      remotionViewportFrame,
      clockDeltaMs,
      burnedTimecode,
      zeroResidualVerified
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
    fs.writeFileSync(path.join(dir, 'scrub_diff_lock_summary.json'), JSON.stringify(summary, null, 2), 'utf-8');
  }

  console.log(`\n[TC-SYNC-02 METRICS]`);
  console.log(`  -> Ref / Remotion Frame : ${refDecoderFrame} / ${remotionViewportFrame} (target=${TARGET_FRAME})`);
  console.log(`  -> Clock Slice Δt       : ${clockDeltaMs} ms (target=0.00ms)`);
  console.log(`  -> Burned Timecode      : '${burnedTimecode}' (expected='${independentTimecode}')`);
  console.log(`  -> Zero Residual        : ${zeroResidualVerified}`);
  console.log(`\nTC-SYNC-02 VERDICT: ${summary.verdict} ${failureReason ? `(${failureReason})` : ''}`);

  return summary;
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  runScrubDiffLockBenchmark()
    .then((s) => {
      if (s.verdict !== 'PASSED') process.exit(1);
    })
    .catch((err) => {
      console.error('[TC-SYNC-02-FATAL]', err);
      process.exit(1);
    });
}
