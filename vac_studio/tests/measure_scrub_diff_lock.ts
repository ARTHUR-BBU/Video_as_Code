/**
 * Video-as-Code Studio - M1.3 Scrub & Diff Zero-Error Frame Lock Benchmark
 * Standard: ISO/IEC/IEEE 29148:2018 | PRD v2.1.2 §8.2 Use Case 4 (TC-SYNC-02)
 *
 * ZERO-ECHO INDEPENDENT READBACK CONTRACT (Eve M1.3 Skeleton Audit + 必修 A):
 * 1. 严禁信任 scrubTo() 返回值：测试主动丢弃 scrub 调用返回值，全部指标均通过 Chrome CDP 独立读回；
 * 2. 独立光学解码：从 #vac-ref-diff-canvas 右上角 16 个 8x8 离散像素块（lum >= 200 -> 1, lum <= 55 -> 0, MSB-first）
 *    直接解码 16-bit 帧号 opticalDecodedFrame，并由测试独立换算 SMPTE 60fps 时间码；
 * 3. 独立视口读回：通过 window.__VAC_GET_REMOTION_CURRENT_FRAME__() 读回 Remotion 播放器真实帧号；
 * 4. 锚点零容差 + 100 点跨素材盲测硬红线：
 *    - 锚点 N=450 (00:00:07:30)：clockDeltaMs === 0、audioClockDeltaMs === 0、ptsDeltaMs === 0、回跳 SHA-256 逐字节一致；
 *    - 跨 3 套独立素材（900f / 360f / 450f）共 100 个随机擦洗释放点：maxOpticalFrameDelta === 0，maxClockDeltaMs <= 1.0ms，
 *      staleResidualViolations === 0（任一 (assetId, frame) 切换均产生独立像素哈希，零残帧复用）。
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
    randomSampleCount: number;
    crossAssetCount: number;
    maxOpticalFrameDelta: number;
    maxClockDeltaMs: number;
    staleResidualViolations: number;
  };
  verdict: 'PASSED' | 'FAILED';
  failureReason?: string;
}

const FPS = 60;
const TARGET_FRAME = 450;
const EXPECTED_TIME_S = 7.5;
const EXPECTED_TIME_MS = 7500;
const SCRUB_SEQUENCE = [120, 899, 0, 450, 0, 450];
const MAX_CLOCK_DELTA_BUDGET_MS = 1.0;

interface AssetProfile {
  id: string;
  totalFrames: number;
  fps: number;
  sampleCount: number;
}

const CROSS_ASSET_PROFILES: AssetProfile[] = [
  { id: 'asset_a_900f', totalFrames: 900, fps: 60, sampleCount: 40 },
  { id: 'asset_b_360f', totalFrames: 360, fps: 60, sampleCount: 30 },
  { id: 'asset_c_450f', totalFrames: 450, fps: 60, sampleCount: 30 }
];

function mulberry32(seed: number): () => number {
  let t = seed >>> 0;
  return () => {
    t += 0x6d2b79f5;
    let r = Math.imul(t ^ (t >>> 15), 1 | t);
    r ^= r + Math.imul(r ^ (r >>> 7), 61 | r);
    return ((r ^ (r >>> 14)) >>> 0) / 4294967296;
  };
}

function generateBlindTargets(seed: number, totalFrames: number, count: number): number[] {
  const rng = mulberry32(seed);
  const targets: number[] = [];
  let prev = -1;
  for (let i = 0; i < count; i++) {
    let next = Math.floor(rng() * totalFrames);
    if (next === prev) {
      next = (next + 17) % totalFrames;
    }
    targets.push(next);
    prev = next;
  }
  return targets;
}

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

function buildReadbackEval(target: number, rafCount: number): string {
  const rafWait = rafCount >= 2
    ? 'await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));'
    : 'await new Promise((r) => requestAnimationFrame(r));';
  return `(async () => {
    await window.__VAC_SCRUB_TO_FRAME__(${target});
    ${rafWait}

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
  })()`;
}

export async function runScrubDiffLockBenchmark(): Promise<ScrubDiffLockSummary> {
  console.log('\n' + '='.repeat(80));
  console.log('M1.3 GATE (C1): SCRUB & DIFF ZERO-ERROR FRAME LOCK (TC-SYNC-02)');
  console.log(`Target: N=${TARGET_FRAME} (${EXPECTED_TIME_S.toFixed(3)}s | 00:00:07:30) + 100 Cross-Asset Blind Points | Δt <= 1.0ms`);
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
  let randomSampleCount = 0;
  let crossAssetCount = 0;
  let maxOpticalFrameDelta = -1;
  let maxClockDeltaMs = -1;
  let staleResidualViolations = -1;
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
          typeof window.__VAC_SELECT_DIFF_ASSET__ === 'function' &&
          typeof window.__VAC_SCRUB_TO_FRAME__ === 'function' &&
          document.getElementById('vac-ref-diff-canvas') instanceof HTMLCanvasElement
        )`,
        15000
      );

      // Phase 1: Anchor & Deterministic Repeat Check on asset_a_900f
      await harness.evaluate(`window.__VAC_SELECT_DIFF_ASSET__('asset_a_900f', 900, 60)`, false);
      const snapshots: Record<number, InPageReadbackResult[]> = {};

      for (const target of SCRUB_SEQUENCE) {
        const readback = await harness.evaluate<InPageReadbackResult>(buildReadbackEval(target, 2), true, 15000);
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

        // Phase 2 (必修 A): >= 100 Cross-Asset Blind Random Release Points
        let worstFrameDelta = 0;
        let worstClockDeltaMs = 0;
        let residualViolations = 0;
        const seenShaByKey = new Map<string, string>();
        const allObservedShas = new Map<string, string>(); // sha -> key

        for (let aIdx = 0; aIdx < CROSS_ASSET_PROFILES.length; aIdx++) {
          const asset = CROSS_ASSET_PROFILES[aIdx];
          await harness.evaluate(`window.__VAC_SELECT_DIFF_ASSET__('${asset.id}', ${asset.totalFrames}, ${asset.fps})`, false);
          const blindTargets = generateBlindTargets(20261206 + aIdx * 97, asset.totalFrames, asset.sampleCount);

          for (const target of blindTargets) {
            const rb = await harness.evaluate<InPageReadbackResult>(buildReadbackEval(target, 1), true, 15000);
            randomSampleCount++;

            const optDelta = Math.abs(rb.opticalDecodedFrame - target);
            const remDelta = Math.abs(rb.remotionViewportFrame - target);
            worstFrameDelta = Math.max(worstFrameDelta, optDelta, remDelta);

            const expectedMs = (target / asset.fps) * 1000;
            const streamDt = Math.abs((rb.opticalDecodedFrame / asset.fps) * 1000 - (rb.remotionViewportFrame / asset.fps) * 1000);
            const audioDt = Math.abs(rb.masterClockTimeS * 1000 - expectedMs);
            const ptsDt = Math.abs(rb.canvasPtsMs - expectedMs);
            worstClockDeltaMs = Math.max(worstClockDeltaMs, streamDt, audioDt, ptsDt);

            const key = `${asset.id}#${target}`;
            const prevShaForKey = seenShaByKey.get(key);
            if (prevShaForKey && prevShaForKey !== rb.pixelSha256) {
              residualViolations++;
            }
            seenShaByKey.set(key, rb.pixelSha256);

            const ownerOfSha = allObservedShas.get(rb.pixelSha256);
            if (ownerOfSha && ownerOfSha !== key) {
              residualViolations++;
            }
            allObservedShas.set(rb.pixelSha256, key);
          }
          crossAssetCount++;
        }

        maxOpticalFrameDelta = worstFrameDelta;
        maxClockDeltaMs = +worstClockDeltaMs.toFixed(4);
        staleResidualViolations = residualViolations;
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
    zeroResidualVerified &&
    randomSampleCount >= 100 &&
    crossAssetCount === CROSS_ASSET_PROFILES.length &&
    maxOpticalFrameDelta === 0 &&
    maxClockDeltaMs >= 0 &&
    maxClockDeltaMs <= MAX_CLOCK_DELTA_BUDGET_MS &&
    staleResidualViolations === 0;

  if (!passed && !failureReason) {
    failureReason = `TC-SYNC-02 assertion failed: optical=${opticalDecodedFrame}, remotion=${remotionViewportFrame}, dt=${clockDeltaMs}ms, randomCount=${randomSampleCount}, maxOptDelta=${maxOpticalFrameDelta}, maxClockDt=${maxClockDeltaMs}ms, staleViolations=${staleResidualViolations}`;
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
      zeroResidualVerified,
      randomSampleCount,
      crossAssetCount,
      maxOpticalFrameDelta,
      maxClockDeltaMs,
      staleResidualViolations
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
  console.log(`  -> Anchor N=450 Optical / Remotion : ${opticalDecodedFrame} / ${remotionViewportFrame} (target=${TARGET_FRAME})`);
  console.log(`  -> Anchor Clock / Audio / PTS Δt   : ${clockDeltaMs} / ${audioClockDeltaMs} / ${ptsDeltaMs} ms (target=0.00ms)`);
  console.log(`  -> Optical Timecode                : '${opticalTimecode}' (expected='${independentTimecode}')`);
  console.log(`  -> Zero Residual (SHA-256)         : ${zeroResidualVerified} (repeatMatch=${deterministicRepeatShaMatch})`);
  console.log(`  -> Cross-Asset Blind Matrix        : ${randomSampleCount} pts / ${crossAssetCount} assets | maxΔf=${maxOpticalFrameDelta} | maxΔt=${maxClockDeltaMs}ms <= ${MAX_CLOCK_DELTA_BUDGET_MS}ms | stale=${staleResidualViolations}`);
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
