/**
 * Video-as-Code Studio - Dual-Stream Pixel Diff & Turbo Heatmap Benchmark
 * Standard: ISO/IEC/IEEE 29148:2018 | PRD v2.1.2 §2.4, §8.4 TC-DIFF-01
 *
 * SPECIFICATION (TC-DIFF-01 验收条款):
 * 1. 双流 1920x1080 RGB 缓冲区的像素欧氏差值矩阵计算耗时 <= 16.67ms (60fps 1 帧预算);
 * 2. 几何方块产生 10px X 轴向右位移偏差时，边缘 4,000 像素的差分标量 D(x,y) > 15，
 *    必须被 Turbo 伪彩色映射为高亮红色/品红半透明覆层 (alpha > 0, R > 180);
 * 3. 无位移偏差的背景及重叠区域 (D(x,y) <= 5) 必须 100% 保持全透明 (alpha === 0);
 * 4. 全图平均差分标量 D_bar 与独立解析理论值误差 < 0.001 (证据独立于被告).
 */

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

export interface DiffHeatmapSummary {
  testCaseId: 'TC-DIFF-01';
  standard: 'ISO/IEC/IEEE 29148:2018 (PRD v2.1.2 §2.4 & §8.4)';
  evaluatedAt: string;
  workload: {
    width: number;
    height: number;
    blockSizePx: number;
    displacementXPx: number;
    expectedDisplacedPixels: number;
    expectedMeanDiff: number;
  };
  metrics: {
    computeTimeMs: number;
    withinOneFrameBudget: boolean;
    reportedMeanDiff: number;
    meanDiffError: number;
    meanDiffAccurate: boolean;
    transparentBackgroundPercent: number;
    highlightedEdgePercent: number;
    heatmapContractPassed: boolean;
  };
  verdict: 'PASSED' | 'FAILED';
  failureReason?: string;
}

function buildSyntheticBuffers(width: number, height: number, blockSize: number, shiftX: number) {
  const totalPixels = width * height;
  const refBuf = new Uint8ClampedArray(totalPixels * 4);
  const codeBuf = new Uint8ClampedArray(totalPixels * 4);

  // Fill background (#0B0C10, alpha 255)
  for (let i = 0; i < totalPixels; i++) {
    const o = i * 4;
    refBuf[o] = 11;
    refBuf[o + 1] = 12;
    refBuf[o + 2] = 16;
    refBuf[o + 3] = 255;

    codeBuf[o] = 11;
    codeBuf[o + 1] = 12;
    codeBuf[o + 2] = 16;
    codeBuf[o + 3] = 255;
  }

  // Draw 200x200 bright square (#F0F4F8) at (400, 400) in refBuf and (400 + shiftX, 400) in codeBuf
  const x0 = 400;
  const y0 = 400;
  for (let y = y0; y < y0 + blockSize; y++) {
    for (let x = x0; x < x0 + blockSize; x++) {
      const oRef = (y * width + x) * 4;
      refBuf[oRef] = 240;
      refBuf[oRef + 1] = 244;
      refBuf[oRef + 2] = 248;

      const oCode = (y * width + (x + shiftX)) * 4;
      codeBuf[oCode] = 240;
      codeBuf[oCode + 1] = 244;
      codeBuf[oCode + 2] = 248;
    }
  }

  // Analytical ground truth (independent of engine under test):
  // Left exposed strip: shiftX * blockSize; Right new strip: shiftX * blockSize
  const displacedPixels = 2 * shiftX * blockSize;
  const perPixelDiff = (Math.abs(240 - 11) + Math.abs(244 - 12) + Math.abs(248 - 16)) / 3.0; // 231.0
  const expectedMeanDiff = (displacedPixels * perPixelDiff) / totalPixels;

  return { refBuf, codeBuf, displacedPixels, expectedMeanDiff, x0, y0 };
}

export async function runDiffHeatmapBenchmark(): Promise<DiffHeatmapSummary> {
  console.log('\n' + '='.repeat(80));
  console.log('M2 GATE: DUAL-STREAM PIXEL DIFF & TURBO HEATMAP PRECISION (TC-DIFF-01)');
  console.log('Criteria: 1920x1080 <= 16.67ms | Independent D_bar exact | BG alpha===0 | Edge highlighted');
  console.log('='.repeat(80));

  const W = 1920;
  const H = 1080;
  const BLOCK = 200;
  const SHIFT_X = 10;

  const { refBuf, codeBuf, displacedPixels, expectedMeanDiff, x0, y0 } = buildSyntheticBuffers(W, H, BLOCK, SHIFT_X);

  let engineLoaded = false;
  let computeTimeMs = -1;
  let reportedMeanDiff = -1;
  let heatmapRgba: Uint8ClampedArray | null = null;

  try {
    const diffMod = await import('../src/diff/diffEngine.js').catch(() => null);
    if (diffMod && typeof diffMod.computeFrameDiff === 'function') {
      engineLoaded = true;
      // Warmup 1 call to avoid JIT cold-start skew on single-frame timing, then measure
      diffMod.computeFrameDiff(refBuf, codeBuf, W, H);
      const t0 = performance.now();
      const result = diffMod.computeFrameDiff(refBuf, codeBuf, W, H);
      computeTimeMs = +(performance.now() - t0).toFixed(3);
      reportedMeanDiff = result.meanDiff;
      heatmapRgba = result.heatmapRgba;
    } else {
      console.log('[SKELETON-AUDIT] Diff engine hook registered (src/diff/diffEngine.ts). Pending implementation.');
    }
  } catch (err: any) {
    console.warn('[DIFF-WARN]', err.message);
  }

  // Independent pixel-by-pixel verification of the engine's output heatmapRgba
  let transparentBgCount = 0;
  let totalBgCount = 0;
  let highlightedEdgeCount = 0;
  let totalEdgeCount = 0;

  if (heatmapRgba && heatmapRgba.length === W * H * 4) {
    for (let y = 0; y < H; y++) {
      for (let x = 0; x < W; x++) {
        const inRef = x >= x0 && x < x0 + BLOCK && y >= y0 && y < y0 + BLOCK;
        const inCode = x >= x0 + SHIFT_X && x < x0 + SHIFT_X + BLOCK && y >= y0 && y < y0 + BLOCK;
        const isEdge = inRef !== inCode;
        const o = (y * W + x) * 4;
        const r = heatmapRgba[o];
        const a = heatmapRgba[o + 3];

        if (isEdge) {
          totalEdgeCount++;
          if (a > 0 && r > 180) highlightedEdgeCount++;
        } else {
          totalBgCount++;
          if (a === 0) transparentBgCount++;
        }
      }
    }
  }

  const transparentBackgroundPercent =
    totalBgCount > 0 ? +((transparentBgCount / totalBgCount) * 100).toFixed(4) : 0;
  const highlightedEdgePercent =
    totalEdgeCount > 0 ? +((highlightedEdgeCount / totalEdgeCount) * 100).toFixed(4) : 0;

  const meanDiffError = reportedMeanDiff >= 0 ? +Math.abs(reportedMeanDiff - expectedMeanDiff).toFixed(6) : 999;
  const withinOneFrameBudget = computeTimeMs >= 0 && computeTimeMs <= 16.67;
  const meanDiffAccurate = meanDiffError < 0.001;
  const heatmapContractPassed =
    transparentBackgroundPercent === 100 && highlightedEdgePercent === 100 && totalEdgeCount === displacedPixels;

  let passed = engineLoaded && withinOneFrameBudget && meanDiffAccurate && heatmapContractPassed;
  let failureReason: string | undefined;

  if (!engineLoaded) {
    passed = false;
    failureReason = 'SKELETON_AUDIT_MODE: Diff engine not yet implemented (Pending M2)';
  } else if (!withinOneFrameBudget) {
    passed = false;
    failureReason = `Latency budget exceeded: ${computeTimeMs}ms > 16.67ms`;
  } else if (!meanDiffAccurate) {
    passed = false;
    failureReason = `Mean diff mismatch: reported=${reportedMeanDiff}, expected=${expectedMeanDiff.toFixed(6)}`;
  } else if (!heatmapContractPassed) {
    passed = false;
    failureReason = `Heatmap pixel contract failed: BG transparent=${transparentBackgroundPercent}%, Edge highlighted=${highlightedEdgePercent}%`;
  }

  const summary: DiffHeatmapSummary = {
    testCaseId: 'TC-DIFF-01',
    standard: 'ISO/IEC/IEEE 29148:2018 (PRD v2.1.2 §2.4 & §8.4)',
    evaluatedAt: new Date().toISOString(),
    workload: {
      width: W,
      height: H,
      blockSizePx: BLOCK,
      displacementXPx: SHIFT_X,
      expectedDisplacedPixels: displacedPixels,
      expectedMeanDiff: +expectedMeanDiff.toFixed(6)
    },
    metrics: {
      computeTimeMs,
      withinOneFrameBudget,
      reportedMeanDiff: reportedMeanDiff >= 0 ? +reportedMeanDiff.toFixed(6) : -1,
      meanDiffError,
      meanDiffAccurate,
      transparentBackgroundPercent,
      highlightedEdgePercent,
      heatmapContractPassed
    },
    verdict: passed ? 'PASSED' : 'FAILED',
    failureReason
  };

  const outDirs = [
    path.resolve(__dirname, '..', '..', 'tests', 'm2_gate'),
    path.resolve(__dirname, 'm2_gate')
  ];
  for (const dir of outDirs) {
    if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(path.join(dir, 'diff_heatmap_summary.json'), JSON.stringify(summary, null, 2), 'utf-8');
  }

  console.log(`\n[TC-DIFF-01 METRICS]`);
  console.log(`  -> Compute Latency       : ${computeTimeMs} ms (Budget: <= 16.67 ms)`);
  console.log(`  -> Expected D_bar        : ${expectedMeanDiff.toFixed(6)}`);
  console.log(`  -> Reported D_bar        : ${summary.metrics.reportedMeanDiff} (Error: ${meanDiffError})`);
  console.log(`  -> BG Alpha===0 Fidelity : ${transparentBackgroundPercent}% (Expected: 100%)`);
  console.log(`  -> Edge Turbo Highlight  : ${highlightedEdgePercent}% (Expected: 100% of ${displacedPixels} px)`);
  console.log(`\nTC-DIFF-01 VERDICT: ${summary.verdict} ${failureReason ? `(${failureReason})` : ''}`);

  return summary;
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  runDiffHeatmapBenchmark()
    .then((s) => {
      if (s.verdict !== 'PASSED') process.exit(1);
    })
    .catch((err) => {
      console.error('[TC-DIFF-01-FATAL]', err);
      process.exit(1);
    });
}
