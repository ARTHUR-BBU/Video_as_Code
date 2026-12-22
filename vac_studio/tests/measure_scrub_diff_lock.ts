/**
 * Video-as-Code Studio - M1.3 Scrub & Diff WebCodecs Decode & Frame Identity Lock
 * Standard: ISO/IEC/IEEE 29148:2018 | PRD v2.1.2 §2.3 & §8.2 Use Case 4 (TC-SYNC-02)
 *
 * ZERO-COMPROMISE VERIFICATION CONTRACT (Codex Re-Audit Remediation):
 * 1. WebCodecs VideoDecoder 硬要求：必须使用浏览器原生 WebCodecs VideoDecoder + EncodedVideoChunk + VideoFrame
 *    解码真实 MP4 原片（canvas.dataset.decoder === 'WebCodecs'），N=450 VideoFrame.timestamp 严格 Δt === 0.00ms；
 * 2. 真实用户鼠标拖拽入口：Chrome CDP Input.dispatchMouseEvent 拖动 [data-testid="vac-playhead-canvas"] 到 N=450；
 * 3. 1:1 原生烧录时间码 ROI 逐帧身份核验：从 #vac-ref-roi-canvas (520x140 @ x=1360, y=30) 读取原生像素，
 *    与 ffmpeg 独立解码的 F449 / F450 / F451 原生 ROI 真值比对，断言 roiMad450 <= 4.5 且严格低于 F449/F451 的 0.6×；
 * 4. 三项必失败反例（Negative Controls）：相邻错帧 F449、相邻错帧 F451、纯色错误画面送入同一 validateFrameIdentity() 必须全部拒绝；
 * 5. 跨 3 套真实 MP4（60fps 900f / 24fps 360f / 30fps 450f）100 个随机释放点全量经 WebCodecs 解码并抽检 ffmpeg 真值。
 */

import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { launchStudio, StudioInstance } from '../server/studio_launcher.js';
import { ChromeCdpHarness } from './chrome_cdp_harness.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

export interface ScrubDiffLockSummary {
  testCaseId: 'TC-SYNC-02';
  standard: 'ISO/IEC/IEEE 29148:2018 (PRD v2.1.2 §2.3 & §8.2 Use Case 4)';
  evaluatedAt: string;
  readbackChannel: 'CDP_WEBCODECS_MOUSE_DRAG_AND_FFMPEG_NATIVE_ROI_IDENTITY';
  targetFrame: number;
  expectedTimeS: number;
  expectedTimecode: string;
  scrubSequence: number[];
  metrics: {
    decoderBackend: string;
    mouseDragAnchorFrame: number;
    remotionViewportFrame: number;
    clockDeltaMs: number;
    audioClockDeltaMs: number;
    videoPtsDeltaMs: number;
    expectedTimecode: string;
    canvasPixelSha256: string;
    deterministicRepeatShaMatch: boolean;
    zeroResidualVerified: boolean;
    ffmpegGroundTruthMeanAbsDiff: number;
    roiMad450: number;
    roiMad449: number;
    roiMad451: number;
    adjacentFrame449Rejected: boolean;
    adjacentFrame451Rejected: boolean;
    solidColorRejected: boolean;
    crossAssetFfmpegMaxMeanAbsDiff: number;
    randomSampleCount: number;
    crossAssetCount: number;
    maxFrameDelta: number;
    maxPtsDeltaMs: number;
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
const MAX_PTS_DELTA_BUDGET_MS = 1.0;
const MAX_FFMPEG_PIXEL_MAD = 22.0;
const MAX_ROI_IDENTITY_MAD = 4.5;

interface RealAssetProfile {
  id: string;
  filename: string;
  totalFrames: number;
  fps: number;
  sampleCount: number;
}

const CROSS_ASSET_PROFILES: RealAssetProfile[] = [
  { id: 'asset_a_900f', filename: 'sync_test_1080p60_15s.mp4', totalFrames: 900, fps: 60, sampleCount: 40 },
  { id: 'asset_b_360f', filename: 'sync_test_complex_gop24_24fps_15s.mp4', totalFrames: 360, fps: 24, sampleCount: 30 },
  { id: 'asset_c_450f', filename: 'sync_test_broadcast_gop6_30fps_15s.mp4', totalFrames: 450, fps: 30, sampleCount: 30 }
];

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
  const len = Math.min(a.length, b.length);
  if (len === 0) return 255;
  let sum = 0;
  let count = 0;
  for (let i = 0; i < len; i += 4) {
    sum += Math.abs(a[i] - b[i]) + Math.abs(a[i + 1] - b[i + 1]) + Math.abs(a[i + 2] - b[i + 2]);
    count += 3;
  }
  return +(sum / count).toFixed(3);
}

export function validateFrameIdentity(
  candidateRoi: Uint8Array,
  gt449: Uint8Array,
  gt450: Uint8Array,
  gt451: Uint8Array
): { passed: boolean; mad449: number; mad450: number; mad451: number } {
  const mad449 = computeRgbaMeanAbsDiff(candidateRoi, gt449);
  const mad450 = computeRgbaMeanAbsDiff(candidateRoi, gt450);
  const mad451 = computeRgbaMeanAbsDiff(candidateRoi, gt451);
  const passed =
    mad450 <= MAX_ROI_IDENTITY_MAD &&
    mad450 < mad449 * 0.6 &&
    mad450 < mad451 * 0.6;
  return { passed, mad449, mad450, mad451 };
}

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
  decoderBackend: string;
  canvasFrame: number;
  remotionViewportFrame: number;
  masterClockTimeS: number;
  videoPtsMs: number;
  decodedReadySeq: number;
  pixelSha256: string;
  rgbaBase64?: string;
  roiRgbaBase64?: string;
}

async function readbackCanvasAndStreams(
  harness: ChromeCdpHarness,
  includeRgba = false,
  includeRoi = false
): Promise<InPageReadbackResult> {
  return harness.evaluate<InPageReadbackResult>(
    `(async () => {
      const canvas = document.getElementById('vac-ref-diff-canvas');
      const roiCanvas = document.getElementById('vac-ref-roi-canvas');
      const ctx = canvas.getContext('2d', { willReadFrequently: true });
      const img = ctx.getImageData(0, 0, canvas.width, canvas.height);
      const data = img.data;
      const hashBuf = await crypto.subtle.digest('SHA-256', data);
      const hashHex = Array.from(new Uint8Array(hashBuf)).map((b) => b.toString(16).padStart(2, '0')).join('');

      const toB64 = (arr) => {
        let bin = '';
        const chunk = 0x8000;
        for (let i = 0; i < arr.length; i += chunk) {
          bin += String.fromCharCode.apply(null, Array.from(arr.subarray(i, i + chunk)));
        }
        return btoa(bin);
      };

      let rgbaBase64;
      if (${includeRgba ? 'true' : 'false'}) rgbaBase64 = toB64(data);

      let roiRgbaBase64;
      if (${includeRoi ? 'true' : 'false'} && roiCanvas) {
        const rCtx = roiCanvas.getContext('2d', { willReadFrequently: true });
        const rImg = rCtx.getImageData(0, 0, roiCanvas.width, roiCanvas.height);
        roiRgbaBase64 = toB64(rImg.data);
      }

      return {
        decoderBackend: String(canvas.dataset.decoder || ''),
        canvasFrame: Number(canvas.dataset.frame ?? -1),
        remotionViewportFrame: Number(window.__VAC_GET_REMOTION_CURRENT_FRAME__()),
        masterClockTimeS: Number(window.__VAC_GET_MASTER_CLOCK_TIME_S__()),
        videoPtsMs: Number(canvas.dataset.ptsMs ?? -1),
        decodedReadySeq: Number(canvas.dataset.decodedReady ?? 0),
        pixelSha256: hashHex,
        rgbaBase64,
        roiRgbaBase64
      };
    })()`,
    true,
    15000
  );
}

async function waitForDecodedFrame(
  harness: ChromeCdpHarness,
  expectedFrame: number,
  prevSeq: number,
  timeoutMs = 5000
): Promise<void> {
  await harness.waitForCondition(
    `(() => {
      const c = document.getElementById('vac-ref-diff-canvas');
      if (!c) return false;
      const seq = Number(c.dataset.decodedReady || 0);
      const frm = Number(c.dataset.frame ?? -1);
      return seq > ${prevSeq} && frm === ${expectedFrame};
    })()`,
    timeoutMs,
    10
  );
}

export async function runScrubDiffLockBenchmark(): Promise<ScrubDiffLockSummary> {
  console.log('\n' + '='.repeat(80));
  console.log('M1.3 GATE (C1): WEBCODECS MP4 SCRUB & FRAME IDENTITY LOCK (TC-SYNC-02)');
  console.log(`Target: Mouse Drag -> N=${TARGET_FRAME} (00:00:07:30) + 1:1 ROI Identity (vs F449/F451) + 100 Blind Points`);
  console.log('='.repeat(80));

  const independentTimecode = formatExpectedTimecode(TARGET_FRAME, FPS);

  let decoderBackend = '';
  let mouseDragAnchorFrame = -1;
  let remotionViewportFrame = -1;
  let clockDeltaMs = -1;
  let audioClockDeltaMs = -1;
  let videoPtsDeltaMs = -1;
  let canvasPixelSha256 = '';
  let deterministicRepeatShaMatch = false;
  let zeroResidualVerified = false;
  let ffmpegGroundTruthMeanAbsDiff = -1;
  let roiMad450 = -1;
  let roiMad449 = -1;
  let roiMad451 = -1;
  let adjacentFrame449Rejected = false;
  let adjacentFrame451Rejected = false;
  let solidColorRejected = false;
  let crossAssetFfmpegMaxMeanAbsDiff = -1;
  let randomSampleCount = 0;
  let crossAssetCount = 0;
  let maxFrameDelta = -1;
  let maxPtsDeltaMs = -1;
  let staleResidualViolations = -1;
  let failureReason: string | undefined;

  let studio: StudioInstance | null = null;
  let harness: ChromeCdpHarness | null = null;

  try {
    const mod = await import('../src/sync/scrubDiffController.js').catch(() => null);
    if (!mod || typeof mod.createScrubDiffController !== 'function') {
      failureReason = 'SKELETON_AUDIT_MODE: M1.3 scrubDiffController (src/sync/scrubDiffController.ts) not yet implemented';
    } else {
      studio = await launchStudio({ viewportPort: 8848, daemonStartPort: 9720 });
      const viewportUrl = studio.viewportUrl;
      const daemonPort = studio.daemonPort;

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
          typeof window.__VAC_SEEK__ === 'function' &&
          document.querySelector('[data-testid="vac-playhead-canvas"]') instanceof HTMLCanvasElement &&
          document.getElementById('vac-ref-diff-canvas') instanceof HTMLCanvasElement &&
          document.getElementById('vac-ref-roi-canvas') instanceof HTMLCanvasElement
        )`,
        15000
      );

      // Load canonical Asset A (60fps, 900f) via WebCodecs GOP index + MP4 Range HTTP
      const assetA = CROSS_ASSET_PROFILES[0];
      const assetAUrl = `http://127.0.0.1:${daemonPort}/api/media/sync-assets/${assetA.filename}`;
      await harness.evaluate(
        `window.__VAC_SELECT_DIFF_ASSET__('${assetA.id}', ${assetA.totalFrames}, ${assetA.fps}, '${assetAUrl}')`,
        true,
        15000
      );

      // Phase 1: REAL USER MOUSE DRAG on PlayheadCanvas to exact N=450 (00:00:07:30)
      const initSeq = await harness.evaluate<number>(
        `Number(document.getElementById('vac-ref-diff-canvas').dataset.decodedReady || 0)`
      );
      await harness.evaluate(`window.__VAC_SEEK__(0)`, false);
      await waitForDecodedFrame(harness, 0, initSeq);

      const playheadRect = await harness.evaluate<{ left: number; top: number; width: number; height: number }>(
        `(() => {
          const r = document.querySelector('[data-testid="vac-playhead-canvas"]').getBoundingClientRect();
          return { left: r.left, top: r.top, width: r.width, height: r.height };
        })()`
      );

      const seqBeforeDrag = await harness.evaluate<number>(
        `Number(document.getElementById('vac-ref-diff-canvas').dataset.decodedReady || 0)`
      );

      const startX = playheadRect.left + 2;
      const targetX = playheadRect.left + (TARGET_FRAME / (assetA.totalFrames - 1)) * playheadRect.width;
      const y = playheadRect.top + 8;

      await harness.send('Input.dispatchMouseEvent', { type: 'mousePressed', x: startX, y, button: 'left', clickCount: 1 });
      await harness.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: (startX + targetX) / 2, y, button: 'left' });
      await harness.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: targetX, y, button: 'left' });
      await harness.send('Input.dispatchMouseEvent', { type: 'mouseReleased', x: targetX, y, button: 'left', clickCount: 1 });

      await waitForDecodedFrame(harness, TARGET_FRAME, seqBeforeDrag);
      const dragReadback = await readbackCanvasAndStreams(harness, true, true);

      decoderBackend = dragReadback.decoderBackend;
      mouseDragAnchorFrame = dragReadback.canvasFrame;
      remotionViewportFrame = dragReadback.remotionViewportFrame;
      canvasPixelSha256 = dragReadback.pixelSha256;
      clockDeltaMs = +Math.abs((mouseDragAnchorFrame / FPS) * 1000 - (remotionViewportFrame / FPS) * 1000).toFixed(4);
      audioClockDeltaMs = +Math.abs(dragReadback.masterClockTimeS * 1000 - EXPECTED_TIME_MS).toFixed(4);
      videoPtsDeltaMs = +Math.abs(dragReadback.videoPtsMs - EXPECTED_TIME_MS).toFixed(4);

      // Independent ffmpeg full-frame & 1:1 native burned-timecode ROI ground truths (F449, F450, F451)
      const assetADiskPath = resolveSyncAssetOnDisk(assetA.filename);
      const gtRgba450 = decodeFfmpegRgba(assetADiskPath, EXPECTED_TIME_S, 'scale=320:180');
      const browserRgba450 = Uint8Array.from(Buffer.from(dragReadback.rgbaBase64 || '', 'base64'));
      ffmpegGroundTruthMeanAbsDiff = computeRgbaMeanAbsDiff(browserRgba450, gtRgba450);

      const gtRoi449 = decodeFfmpegRgba(assetADiskPath, 449 / FPS, 'crop=520:140:1360:30');
      const gtRoi450 = decodeFfmpegRgba(assetADiskPath, 450 / FPS, 'crop=520:140:1360:30');
      const gtRoi451 = decodeFfmpegRgba(assetADiskPath, 451 / FPS, 'crop=520:140:1360:30');
      const browserRoi450 = Uint8Array.from(Buffer.from(dragReadback.roiRgbaBase64 || '', 'base64'));

      const identityCheck = validateFrameIdentity(browserRoi450, gtRoi449, gtRoi450, gtRoi451);
      roiMad449 = identityCheck.mad449;
      roiMad450 = identityCheck.mad450;
      roiMad451 = identityCheck.mad451;

      // Mandatory Negative Controls (F449 wrong frame, F451 wrong frame, flat solid color)
      adjacentFrame449Rejected = !validateFrameIdentity(gtRoi449, gtRoi449, gtRoi450, gtRoi451).passed;
      adjacentFrame451Rejected = !validateFrameIdentity(gtRoi451, gtRoi449, gtRoi450, gtRoi451).passed;
      const solidRoi = new Uint8Array(520 * 140 * 4);
      for (let i = 0; i < solidRoi.length; i += 4) {
        solidRoi[i] = 40; solidRoi[i + 1] = 80; solidRoi[i + 2] = 120; solidRoi[i + 3] = 255;
      }
      solidColorRejected = !validateFrameIdentity(solidRoi, gtRoi449, gtRoi450, gtRoi451).passed;

      // Deterministic repeat & zero-residual verification across [120, 899, 0, 450, 0, 450]
      const seqSnapshots: Record<number, InPageReadbackResult[]> = {};
      for (const f of SCRUB_SEQUENCE) {
        const prev = await harness.evaluate<number>(
          `Number(document.getElementById('vac-ref-diff-canvas').dataset.decodedReady || 0)`
        );
        await harness.evaluate(`window.__VAC_SEEK__(${f})`, false);
        await waitForDecodedFrame(harness, f, prev);
        const rb = await readbackCanvasAndStreams(harness, false, false);
        if (!seqSnapshots[f]) seqSnapshots[f] = [];
        seqSnapshots[f].push(rb);
      }

      const first450 = seqSnapshots[TARGET_FRAME]?.[0];
      const second450 = seqSnapshots[TARGET_FRAME]?.[1];
      const staleShas = new Set<string>();
      for (const staleFrame of [120, 899, 0]) {
        for (const s of seqSnapshots[staleFrame] || []) staleShas.add(s.pixelSha256);
      }
      deterministicRepeatShaMatch =
        Boolean(first450 && second450) &&
        first450.pixelSha256 === second450.pixelSha256 &&
        second450.pixelSha256 === dragReadback.pixelSha256;
      zeroResidualVerified = deterministicRepeatShaMatch && !staleShas.has(dragReadback.pixelSha256);

      // Phase 2: >= 100 Cross-Asset Blind Random Release Points via WebCodecs + Sampled ffmpeg GT
      let worstFrameDelta = 0;
      let worstPtsDeltaMs = 0;
      let worstCrossAssetMad = 0;
      let residualViolations = 0;
      const seenShaByKey = new Map<string, string>();
      const allObservedShas = new Map<string, string>();

      for (let aIdx = 0; aIdx < CROSS_ASSET_PROFILES.length; aIdx++) {
        const asset = CROSS_ASSET_PROFILES[aIdx];
        const mediaUrl = `http://127.0.0.1:${daemonPort}/api/media/sync-assets/${asset.filename}`;
        await harness.evaluate(
          `window.__VAC_SELECT_DIFF_ASSET__('${asset.id}', ${asset.totalFrames}, ${asset.fps}, '${mediaUrl}')`,
          true,
          15000
        );

        const blindTargets = generateBlindTargets(20261206 + aIdx * 97, asset.totalFrames, asset.sampleCount);
        const diskPath = resolveSyncAssetOnDisk(asset.filename);

        for (let tIdx = 0; tIdx < blindTargets.length; tIdx++) {
          const target = blindTargets[tIdx];
          const prev = await harness.evaluate<number>(
            `Number(document.getElementById('vac-ref-diff-canvas').dataset.decodedReady || 0)`
          );
          await harness.evaluate(`window.__VAC_SEEK__(${target})`, false);
          await waitForDecodedFrame(harness, target, prev);

          const checkFfmpeg = tIdx === 0 || tIdx === Math.floor(blindTargets.length / 2) || tIdx === blindTargets.length - 1;
          const rb = await readbackCanvasAndStreams(harness, checkFfmpeg, false);
          randomSampleCount++;

          const frameDelta = Math.max(
            Math.abs(rb.canvasFrame - target),
            Math.abs(rb.remotionViewportFrame - target)
          );
          worstFrameDelta = Math.max(worstFrameDelta, frameDelta);

          const expectedMs = Math.round((target * 1_000_000) / asset.fps) / 1000;
          const ptsDt = Math.abs(rb.videoPtsMs - expectedMs);
          const audioDt = Math.abs(rb.masterClockTimeS * 1000 - (target / asset.fps) * 1000);
          worstPtsDeltaMs = Math.max(worstPtsDeltaMs, ptsDt, audioDt);

          if (checkFfmpeg) {
            const gtRgba = decodeFfmpegRgba(diskPath, target / asset.fps, 'scale=320:180');
            const actualRgba = Uint8Array.from(Buffer.from(rb.rgbaBase64 || '', 'base64'));
            const mad = computeRgbaMeanAbsDiff(actualRgba, gtRgba);
            worstCrossAssetMad = Math.max(worstCrossAssetMad, mad);
          }

          const key = `${asset.id}#${target}`;
          const prevSha = seenShaByKey.get(key);
          if (prevSha && prevSha !== rb.pixelSha256) residualViolations++;
          seenShaByKey.set(key, rb.pixelSha256);

          const owner = allObservedShas.get(rb.pixelSha256);
          if (owner && owner !== key) residualViolations++;
          allObservedShas.set(rb.pixelSha256, key);
        }
        crossAssetCount++;
      }

      maxFrameDelta = worstFrameDelta;
      maxPtsDeltaMs = +worstPtsDeltaMs.toFixed(4);
      crossAssetFfmpegMaxMeanAbsDiff = +worstCrossAssetMad.toFixed(3);
      staleResidualViolations = residualViolations;
    }
  } catch (err: any) {
    failureReason = `TC-SYNC-02 WebCodecs execution error: ${err.message}`;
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
    decoderBackend === 'WebCodecs' &&
    mouseDragAnchorFrame === TARGET_FRAME &&
    remotionViewportFrame === TARGET_FRAME &&
    clockDeltaMs === 0 &&
    audioClockDeltaMs === 0 &&
    videoPtsDeltaMs === 0 &&
    ffmpegGroundTruthMeanAbsDiff >= 0 &&
    ffmpegGroundTruthMeanAbsDiff <= MAX_FFMPEG_PIXEL_MAD &&
    identityCheckPassed(roiMad449, roiMad450, roiMad451) &&
    adjacentFrame449Rejected &&
    adjacentFrame451Rejected &&
    solidColorRejected &&
    crossAssetFfmpegMaxMeanAbsDiff >= 0 &&
    crossAssetFfmpegMaxMeanAbsDiff <= MAX_FFMPEG_PIXEL_MAD &&
    zeroResidualVerified &&
    randomSampleCount >= 100 &&
    crossAssetCount === CROSS_ASSET_PROFILES.length &&
    maxFrameDelta === 0 &&
    maxPtsDeltaMs >= 0 &&
    maxPtsDeltaMs <= MAX_PTS_DELTA_BUDGET_MS &&
    staleResidualViolations === 0;

  if (!passed && !failureReason) {
    failureReason = `TC-SYNC-02 assertion failed: decoder=${decoderBackend}, drag=${mouseDragAnchorFrame}, remotion=${remotionViewportFrame}, dt=${clockDeltaMs}ms, ptsDt=${videoPtsDeltaMs}ms, roi450=${roiMad450} (449=${roiMad449}, 451=${roiMad451}), neg=[${adjacentFrame449Rejected},${adjacentFrame451Rejected},${solidColorRejected}], random=${randomSampleCount}, maxDt=${maxPtsDeltaMs}ms, stale=${staleResidualViolations}`;
  }

  const summary: ScrubDiffLockSummary = {
    testCaseId: 'TC-SYNC-02',
    standard: 'ISO/IEC/IEEE 29148:2018 (PRD v2.1.2 §2.3 & §8.2 Use Case 4)',
    evaluatedAt: new Date().toISOString(),
    readbackChannel: 'CDP_WEBCODECS_MOUSE_DRAG_AND_FFMPEG_NATIVE_ROI_IDENTITY',
    targetFrame: TARGET_FRAME,
    expectedTimeS: EXPECTED_TIME_S,
    expectedTimecode: independentTimecode,
    scrubSequence: SCRUB_SEQUENCE,
    metrics: {
      decoderBackend,
      mouseDragAnchorFrame,
      remotionViewportFrame,
      clockDeltaMs,
      audioClockDeltaMs,
      videoPtsDeltaMs,
      expectedTimecode: independentTimecode,
      canvasPixelSha256,
      deterministicRepeatShaMatch,
      zeroResidualVerified,
      ffmpegGroundTruthMeanAbsDiff,
      roiMad450,
      roiMad449,
      roiMad451,
      adjacentFrame449Rejected,
      adjacentFrame451Rejected,
      solidColorRejected,
      crossAssetFfmpegMaxMeanAbsDiff,
      randomSampleCount,
      crossAssetCount,
      maxFrameDelta,
      maxPtsDeltaMs,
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

  console.log(`\n[TC-SYNC-02 METRICS (WEBCODECS + MOUSE DRAG + NATIVE ROI IDENTITY)]`);
  console.log(`  -> Decoder / Mouse N=450 / Remotion : ${decoderBackend} / ${mouseDragAnchorFrame} / ${remotionViewportFrame}`);
  console.log(`  -> Clock / Audio / VideoFrame Δt    : ${clockDeltaMs} / ${audioClockDeltaMs} / ${videoPtsDeltaMs} ms (0.00ms)`);
  console.log(`  -> Native ROI MAD (F450 vs 449/451) : ${roiMad450} vs (${roiMad449} / ${roiMad451})`);
  console.log(`  -> Negative Controls (449/451/Solid): ${adjacentFrame449Rejected} / ${adjacentFrame451Rejected} / ${solidColorRejected}`);
  console.log(`  -> Cross-Asset 100pt Blind          : ${randomSampleCount} pts / ${crossAssetCount} MP4s | maxΔf=${maxFrameDelta} | maxΔt=${maxPtsDeltaMs}ms | crossGT_MAD=${crossAssetFfmpegMaxMeanAbsDiff} | stale=${staleResidualViolations}`);
  console.log(`\nTC-SYNC-02 VERDICT: ${summary.verdict} ${failureReason ? `(${failureReason})` : ''}`);

  return summary;
}

function identityCheckPassed(mad449: number, mad450: number, mad451: number): boolean {
  return mad450 >= 0 && mad450 <= MAX_ROI_IDENTITY_MAD && mad450 < mad449 * 0.6 && mad450 < mad451 * 0.6;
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
