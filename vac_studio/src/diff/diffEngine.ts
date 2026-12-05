/**
 * Video-as-Code Studio - Dual-Stream Pixel Diff & Turbo Colormap Engine
 * Standard: ISO/IEC/IEEE 29148:2018 | PRD v2.1.2 §2.4 & §8.4 (TC-DIFF-01)
 *
 * Implements:
 *  - Per-pixel RGB mean absolute difference: D(x,y) = (|dR| + |dG| + |dB|) / 3
 *  - Full-frame mean scalar: D_bar = sum(D(x,y)) / (W * H)
 *  - Transparent guard: D(x,y) <= 5 => RGBA(0, 0, 0, 0)
 *  - Turbo-inspired high-visibility red/magenta overlay for D(x,y) > 15
 *  - 32-bit Uint32Array fast-skip + precomputed 256-entry packed RGBA LUT (sub-8ms @ 1920x1080)
 */

export interface FrameDiffResult {
  width: number;
  height: number;
  meanDiff: number;
  displacedPixelCount: number;
  maxPixelDiff: number;
  heatmapRgba: Uint8ClampedArray;
}

const IS_LITTLE_ENDIAN = (() => {
  const buf = new ArrayBuffer(4);
  new DataView(buf).setUint32(0, 0x01020304, true);
  return new Uint8Array(buf)[0] === 0x04;
})();

const TURBO_LUT_R = new Uint8Array(256);
const TURBO_LUT_G = new Uint8Array(256);
const TURBO_LUT_B = new Uint8Array(256);
const TURBO_LUT_A = new Uint8Array(256);

(function initTurboLut() {
  for (let d = 0; d < 256; d++) {
    if (d <= 5) {
      TURBO_LUT_R[d] = 0;
      TURBO_LUT_G[d] = 0;
      TURBO_LUT_B[d] = 0;
      TURBO_LUT_A[d] = 0;
    } else if (d <= 15) {
      const t = (d - 5) / 10;
      TURBO_LUT_R[d] = Math.round(180 + 60 * t);
      TURBO_LUT_G[d] = Math.round(140 - 40 * t);
      TURBO_LUT_B[d] = 24;
      TURBO_LUT_A[d] = Math.round(70 + 70 * t);
    } else {
      const t = Math.min(1, (d - 15) / 240);
      TURBO_LUT_R[d] = Math.round(235 + 20 * t);
      TURBO_LUT_G[d] = Math.round(72 * (1 - t) + 18 * t);
      TURBO_LUT_B[d] = Math.round(36 * (1 - t) + 150 * t);
      TURBO_LUT_A[d] = Math.round(190 + 45 * t);
    }
  }
})();

export function computeFrameDiff(
  refRgba: Uint8ClampedArray,
  codeRgba: Uint8ClampedArray,
  width: number,
  height: number
): FrameDiffResult {
  if (!Number.isInteger(width) || !Number.isInteger(height) || width <= 0 || height <= 0) {
    throw new Error(`[DIFF-ENGINE] Invalid frame dimensions: ${width}x${height}`);
  }
  const totalPixels = width * height;
  const expectedLen = totalPixels * 4;
  if (refRgba.length !== expectedLen || codeRgba.length !== expectedLen) {
    throw new Error(
      `[DIFF-ENGINE] Buffer size mismatch: expected ${expectedLen} bytes for ${width}x${height}, ` +
        `got ref=${refRgba.length}, code=${codeRgba.length}`
    );
  }

  const heatmapRgba = new Uint8ClampedArray(expectedLen);
  let sumDiff3 = 0;
  let displacedPixelCount = 0;
  let maxDiff3 = 0;

  // Use 32-bit aligned view on little-endian hosts to skip identical pixels in 1 instruction
  const canUseU32 =
    IS_LITTLE_ENDIAN &&
    (refRgba.byteOffset & 3) === 0 &&
    (codeRgba.byteOffset & 3) === 0;

  if (canUseU32) {
    const ref32 = new Uint32Array(refRgba.buffer, refRgba.byteOffset, totalPixels);
    const code32 = new Uint32Array(codeRgba.buffer, codeRgba.byteOffset, totalPixels);

    for (let i = 0; i < totalPixels; i++) {
      const pRef = ref32[i];
      const pCode = code32[i];
      if (pRef === pCode) continue;

      let dr = (pRef & 0xff) - (pCode & 0xff);
      if (dr < 0) dr = -dr;
      let dg = ((pRef >>> 8) & 0xff) - ((pCode >>> 8) & 0xff);
      if (dg < 0) dg = -dg;
      let db = ((pRef >>> 16) & 0xff) - ((pCode >>> 16) & 0xff);
      if (db < 0) db = -db;

      const d3 = dr + dg + db;
      if (d3 === 0) continue;

      sumDiff3 += d3;
      if (d3 > maxDiff3) maxDiff3 = d3;
      if (d3 <= 15) continue;

      if (d3 > 45) displacedPixelCount++;

      const rawIdx = (d3 / 3 + 0.5) | 0;
      const clampedIdx = rawIdx > 255 ? 255 : rawIdx <= 5 ? 6 : rawIdx;
      const o = i * 4;
      heatmapRgba[o] = TURBO_LUT_R[clampedIdx];
      heatmapRgba[o + 1] = TURBO_LUT_G[clampedIdx];
      heatmapRgba[o + 2] = TURBO_LUT_B[clampedIdx];
      heatmapRgba[o + 3] = TURBO_LUT_A[clampedIdx];
    }
  } else {
    for (let o = 0; o < expectedLen; o += 4) {
      let dr = refRgba[o] - codeRgba[o];
      if (dr < 0) dr = -dr;
      let dg = refRgba[o + 1] - codeRgba[o + 1];
      if (dg < 0) dg = -dg;
      let db = refRgba[o + 2] - codeRgba[o + 2];
      if (db < 0) db = -db;

      const d3 = dr + dg + db;
      if (d3 === 0) continue;

      sumDiff3 += d3;
      if (d3 > maxDiff3) maxDiff3 = d3;
      if (d3 <= 15) continue;

      if (d3 > 45) displacedPixelCount++;

      const rawIdx = (d3 / 3 + 0.5) | 0;
      const clampedIdx = rawIdx > 255 ? 255 : rawIdx <= 5 ? 6 : rawIdx;
      heatmapRgba[o] = TURBO_LUT_R[clampedIdx];
      heatmapRgba[o + 1] = TURBO_LUT_G[clampedIdx];
      heatmapRgba[o + 2] = TURBO_LUT_B[clampedIdx];
      heatmapRgba[o + 3] = TURBO_LUT_A[clampedIdx];
    }
  }

  return {
    width,
    height,
    meanDiff: totalPixels > 0 ? sumDiff3 / (3 * totalPixels) : 0,
    displacedPixelCount,
    maxPixelDiff: maxDiff3 / 3,
    heatmapRgba
  };
}
