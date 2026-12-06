/**
 * Video-as-Code Studio - M1.3 Scrub & Diff Zero-Error Frame Lock Benchmark
 * Standard: ISO/IEC/IEEE 29148:2018 | PRD v2.1.2 §8.2 Use Case 4 (TC-SYNC-02)
 *
 * ZERO-ECHO INDEPENDENT READBACK CONTRACT (Eve M1.3 Skeleton Audit Remediation):
 * 1. 严禁信任 scrubTo() 返回值：测试主动丢弃 scrub 调用返回值，全部指标均通过 Chrome CDP 独立读回；
 * 2. 独立光学解码：从 #vac-ref-diff-canvas 右上角 16 个 8x8 离散像素块（lum >= 200 -> 1, lum <= 55 -> 0, MSB-first）
 *    直接解码 16-bit 帧号 opticalDecodedFrame，并由测试独立换算 SMPTE 60fps 时间码；
 * 3. 独立视口读回：通过 window.__VAC_GET_REMOTION_CURRENT_FRAME__() 读回 Remotion 播放器真实帧号；
 * 4. 独立时间切片校验：clockDeltaMs === 0、audioClockDeltaMs === 0、ptsDeltaMs === 0（严格 0.00ms 零容差）；
 * 5. 零残留像素指纹校验：对 getImageData() 全量像素做 SHA-256，校验 F450 像素哈希与 [120, 899, 0] 均不同，
 *    且第二次回跳 F450（0 -> 450）的像素 SHA-256 与第一次 F450 完全一致。
 */

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { launchStudio, StudioInstance } from '../server/studio_launcher.js';
import { ChromeCdpHarness } from './chrome_cdp_harness.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

export interface ScrubDiffLockSummary {
  testCaseId: 'TC-SYNC-02';
  standard: 'ISO/IEC/IEEE 29148:2018 (PRD v2.1.2 §8.2 Use Case 4)';
  evaluatedAt: string;
  readbackChannel: 'CDP_CANVAS_OPTICAL_BARCODE_AND_REMOTION_REF';
  targetFrame: number;
  expectedTimeS: number;
  expectedTimecode: string;
  scrubSequence: number[];
  metrics: {
    opticalDecodedFrame: number;
    remotionViewportFrame: number;
    clockDeltaMs: number;
    audioClockDeltaMs: number;
    ptsDeltaMs: number;
    opticalTimecode: string;
    canvasPixelSha256: string;
    deterministicRepeatShaMatch: boolean;
    zeroResidualVerified: boolean;
  };
  verdict: 'PASSED' | 'FAILED';
  failureReason?: string;
}

const FPS = 60;
const TARGET_FRAME = 450;
const EXPECTED_TIME_S = 7.5;
const EXPECTED_TIME_MS = 7500;
const SCRUB_SEQUENCE = [120, 899, 0, 450, 0, 450];

/**
 * Independent ground-truth timecode formatter (SMPTE 60fps NDF) computed by the test harness.
 */
function formatExpectedTimecode(frame: number, fps: number): string {
  if (frame < 0) return '';
  const ff = frame % fps;
  const totalSec = Math.floor(frame / fps);
  const ss = totalSec % 60;
  const mm = Math.floor(totalSec / 60) % 60;
  const hh = Math.floor(totalSec / 3600);
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${pad(hh)}:${pad(mm)}:${pad(ss)}:${pad(ff)}`;
}

interface InPageReadbackResult {
  opticalDecodedFrame: number;
  remotionViewportFrame: number;
  masterClockTimeS: number;
  canvasPtsMs: number;
  pixelSha256: string;
}

export async function runScrubDiffLockBenchmark(): Promise<ScrubDiffLockSummary> {
  console.log('\n' + '='.repeat(80));
  console.log('M1.3 GATE (C1): SCRUB & DIFF ZERO-ERROR FRAME LOCK (TC-SYNC-02)');
  console.log(`Target: N=${TARGET_FRAME} (${EXPECTED_TIME_S.toFixed(3)}s | 00:00:07:30) | Δt === 0.00ms | CDP Optical Readback`);
  console.log('='.repeat(80));

  const independentTimecode = formatExpectedTimecode(TARGET_FRAME, FPS);

  let opticalDecodedFrame = -1;
  let remotionViewportFrame = -1;
  let clockDeltaMs = -1;
  let audioClockDeltaMs = -1;
  let ptsDeltaMs = -1;
  let opticalTimecode = '';
  let canvasPixelSha256 = '';
  let deterministicRepeatShaMatch = false;
  let zeroResidualVerified = false;
  let failureReason: string | undefined;

  let studio: StudioInstance | null = null;
  let harness: ChromeCdpHarness | null = null;

  try {
    // Skeleton existence gate: fails honestly before src/sync/scrubDiffController.ts is implemented (no Chrome needed in skeleton audit)
    const mod = await import('../src/sync/scrubDiffController.js').catch(() => null);
    if (!mod || typeof mod.createScrubDiffController !== 'function') {
      failureReason = 'SKELETON_AUDIT_MODE: M1.3 scrubDiffController (src/sync/scrubDiffController.ts) not yet implemented';
    } else {
      let viewportUrl = 'http://127.0.0.1:8848';
      try {
        const res = await fetch(viewportUrl);
        if (!res.ok) throw new Error('NOT_RUNNING');
      } catch {
        studio = await launchStudio({ viewportPort: 8848, daemonStartPort: 9720 });
        viewportUrl = studio.viewportUrl;
      }

      harness = new ChromeCdpHarness(9229);
      await harness.connect();
      await harness.navigate(viewportUrl);

      await harness.waitForCondition(
        `Boolean(
          window.__VAC_STUDIO_READY__ &&
          window.__VAC_REMOTION_READY__ &&
          typeof window.__VAC_GET_REMOTION_CURRENT_FRAME__ === 'function' &&
          typeof window.__VAC_GET_MASTER_CLOCK_TIME_S__ === 'function' &&
          typeof window.__VAC_SCRUB_TO_FRAME__ === 'function' &&
          document.getElementById('vac-ref-diff-canvas') instanceof HTMLCanvasElement
        )`,
        15000
      );

      const snapshots: Record<number, InPageReadbackResult[]> = {};

      for (const target of SCRUB_SEQUENCE) {
        // Explicitly discard return value of __VAC_SCRUB_TO_FRAME__ — zero trust in self-reported objects
        const readback = await harness.evaluate<InPageReadbackResult>(
          `(async () => {
            await window.__VAC_SCRUB_TO_FRAME__(${target});
            await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));

            const canvas = document.getElementById('vac-ref-diff-canvas');
            const ctx = canvas.getContext('2d', { willReadFrequently: true });
            const img = ctx.getImageData(0, 0, canvas.width, canvas.height);
            const data = img.data;

            // Independent 16-bit optical barcode decoder in top-right strip:
            // 16 blocks of 8x8px starting at x = canvas.width - 16*8, y = 0 (MSB-first)
            const blockSize = 8;
            const startX = canvas.width - 16 * blockSize;
            let decoded = 0;
            let validBits = 0;
            for (let bit = 0; bit < 16; bit++) {
              const cx = startX + bit * blockSize + 4;
              const cy = 4;
              const idx = (cy * canvas.width + cx) * 4;
              const lum = 0.2126 * data[idx] + 0.7152 * data[idx + 1] + 0.0722 * data[idx + 2];
              if (lum >= 200) {
                decoded = (decoded << 1) | 1;
                validBits++;
              } else if (lum <= 55) {
                decoded = (decoded << 1) | 0;
                validBits++;
              }
            }

            const hashBuf = await crypto.subtle.digest('SHA-256', data);
            const hashHex = Array.from(new Uint8Array(hashBuf)).map((b) => b.toString(16).padStart(2, '0')).join('');

            return {
              opticalDecodedFrame: validBits === 16 ? decoded : -1,
              remotionViewportFrame: Number(window.__VAC_GET_REMOTION_CURRENT_FRAME__()),
              masterClockTimeS: Number(window.__VAC_GET_MASTER_CLOCK_TIME_S__()),
              canvasPtsMs: Number(canvas.dataset.ptsMs),
              pixelSha256: hashHex
            };
          })()`,
          true,
          15000
        );

        if (!snapshots[target]) snapshots[target] = [];
        snapshots[target].push(readback);
      }

      const f450Runs = snapshots[TARGET_FRAME] || [];
      const first450 = f450Runs[0];
      const second450 = f450Runs[1];

      if (!first450 || !second450) {
        failureReason = 'Missing CDP readback snapshots for target frame 450';
      } else {
        opticalDecodedFrame = second450.opticalDecodedFrame;
        remotionViewportFrame = second450.remotionViewportFrame;
        opticalTimecode = formatExpectedTimecode(opticalDecodedFrame, FPS);
        canvasPixelSha256 = second450.pixelSha256;

        clockDeltaMs = +Math.abs((opticalDecodedFrame / FPS) * 1000 - (remotionViewportFrame / FPS) * 1000).toFixed(4);
        audioClockDeltaMs = Number.isFinite(second450.masterClockTimeS)
          ? +Math.abs(second450.masterClockTimeS * 1000 - EXPECTED_TIME_MS).toFixed(4)
          : -1;
        ptsDeltaMs = Number.isFinite(second450.canvasPtsMs)
          ? +Math.abs(second450.canvasPtsMs - EXPECTED_TIME_MS).toFixed(4)
          : -1;

        const staleShas = new Set<string>();
        for (const staleFrame of [120, 899, 0]) {
          for (const snap of snapshots[staleFrame] || []) {
            staleShas.add(snap.pixelSha256);
          }
        }

        deterministicRepeatShaMatch = first450.pixelSha256 === second450.pixelSha256 && second450.pixelSha256.length === 64;
        zeroResidualVerified = deterministicRepeatShaMatch && !staleShas.has(second450.pixelSha256);
      }
    }
  } catch (err: any) {
    failureReason = `TC-SYNC-02 CDP readback execution error: ${err.message}`;
  } finally {
    harness?.close();
    if (studio) {
      await studio.stop();
    }
  }

  const passed =
    !failureReason &&
    opticalDecodedFrame === TARGET_FRAME &&
    remotionViewportFrame === TARGET_FRAME &&
    clockDeltaMs === 0 &&
    audioClockDeltaMs === 0 &&
    ptsDeltaMs === 0 &&
    opticalTimecode === independentTimecode &&
    zeroResidualVerified;

  if (!passed && !failureReason) {
    failureReason = `TC-SYNC-02 assertion failed: optical=${opticalDecodedFrame}, remotion=${remotionViewportFrame}, dt=${clockDeltaMs}ms, audioDt=${audioClockDeltaMs}ms, ptsDt=${ptsDeltaMs}ms, tc='${opticalTimecode}', zeroResidual=${zeroResidualVerified}`;
  }

  const summary: ScrubDiffLockSummary = {
    testCaseId: 'TC-SYNC-02',
    standard: 'ISO/IEC/IEEE 29148:2018 (PRD v2.1.2 §8.2 Use Case 4)',
    evaluatedAt: new Date().toISOString(),
    readbackChannel: 'CDP_CANVAS_OPTICAL_BARCODE_AND_REMOTION_REF',
    targetFrame: TARGET_FRAME,
    expectedTimeS: EXPECTED_TIME_S,
    expectedTimecode: independentTimecode,
    scrubSequence: SCRUB_SEQUENCE,
    metrics: {
      opticalDecodedFrame,
      remotionViewportFrame,
      clockDeltaMs,
      audioClockDeltaMs,
      ptsDeltaMs,
      opticalTimecode,
      canvasPixelSha256,
      deterministicRepeatShaMatch,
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

  console.log(`\n[TC-SYNC-02 METRICS (CDP INDEPENDENT READBACK)]`);
  console.log(`  -> Optical / Remotion Frame : ${opticalDecodedFrame} / ${remotionViewportFrame} (target=${TARGET_FRAME})`);
  console.log(`  -> Clock / Audio / PTS Δt   : ${clockDeltaMs} / ${audioClockDeltaMs} / ${ptsDeltaMs} ms (target=0.00ms)`);
  console.log(`  -> Optical Timecode         : '${opticalTimecode}' (expected='${independentTimecode}')`);
  console.log(`  -> Zero Residual (SHA-256)  : ${zeroResidualVerified} (repeatMatch=${deterministicRepeatShaMatch})`);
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
