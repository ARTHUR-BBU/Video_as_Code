/**
 * Pure TypeScript ISO-BMFF (MP4) H.264/AVC GOP & Sample Table Demuxer
 * Extracts avcC decoder description, codec string, and exact decode/presentation sample table
 * for WebCodecs VideoDecoder (PRD v2.1.2 §2.3).
 */

import fs from 'node:fs';

export interface Mp4SampleEntry {
  decodeIndex: number;
  presentationIndex: number;
  ptsUs: number;
  durationUs: number;
  isKey: boolean;
  offset: number;
  size: number;
}

export interface Mp4VideoIndex {
  codec: string;
  descriptionBase64: string;
  codedWidth: number;
  codedHeight: number;
  timescale: number;
  fps: number;
  totalFrames: number;
  samples: Mp4SampleEntry[];
  ptsOrderToDecodeIndex: number[];
}

interface BoxHeader {
  type: string;
  start: number;
  headerSize: number;
  end: number;
}

function readBoxHeader(buf: Buffer, offset: number, limit: number): BoxHeader | null {
  if (offset + 8 > limit) return null;
  let size = buf.readUInt32BE(offset);
  const type = buf.toString('ascii', offset + 4, offset + 8);
  let headerSize = 8;
  if (size === 1) {
    if (offset + 16 > limit) return null;
    size = Number(buf.readBigUInt64BE(offset + 8));
    headerSize = 16;
  } else if (size === 0) {
    size = limit - offset;
  }
  if (size < headerSize || offset + size > limit) return null;
  return { type, start: offset, headerSize, end: offset + size };
}

function findChildBox(buf: Buffer, start: number, end: number, targetType: string): BoxHeader | null {
  let cursor = start;
  while (cursor + 8 <= end) {
    const box = readBoxHeader(buf, cursor, end);
    if (!box) break;
    if (box.type === targetType) return box;
    cursor = box.end;
  }
  return null;
}

function findChildBoxes(buf: Buffer, start: number, end: number, targetType: string): BoxHeader[] {
  const out: BoxHeader[] = [];
  let cursor = start;
  while (cursor + 8 <= end) {
    const box = readBoxHeader(buf, cursor, end);
    if (!box) break;
    if (box.type === targetType) out.push(box);
    cursor = box.end;
  }
  return out;
}

export function parseMp4VideoIndex(filePath: string): Mp4VideoIndex {
  const buf = fs.readFileSync(filePath);
  const moov = findChildBox(buf, 0, buf.length, 'moov');
  if (!moov) throw new Error(`MP4_DEMUX_ERROR: missing moov box in ${filePath}`);

  const traks = findChildBoxes(buf, moov.start + moov.headerSize, moov.end, 'trak');
  for (const trak of traks) {
    const mdia = findChildBox(buf, trak.start + trak.headerSize, trak.end, 'mdia');
    if (!mdia) continue;
    const hdlr = findChildBox(buf, mdia.start + mdia.headerSize, mdia.end, 'hdlr');
    if (!hdlr) continue;
    const handlerType = buf.toString('ascii', hdlr.start + hdlr.headerSize + 8, hdlr.start + hdlr.headerSize + 12);
    if (handlerType !== 'vide') continue;

    const mdhd = findChildBox(buf, mdia.start + mdia.headerSize, mdia.end, 'mdhd');
    if (!mdhd) throw new Error('MP4_DEMUX_ERROR: missing mdhd');
    const mdhdDataStart = mdhd.start + mdhd.headerSize;
    const mdhdVersion = buf.readUInt8(mdhdDataStart);
    const timescale = mdhdVersion === 1
      ? buf.readUInt32BE(mdhdDataStart + 20)
      : buf.readUInt32BE(mdhdDataStart + 12);

    const minf = findChildBox(buf, mdia.start + mdia.headerSize, mdia.end, 'minf');
    const stbl = minf ? findChildBox(buf, minf.start + minf.headerSize, minf.end, 'stbl') : null;
    if (!stbl) throw new Error('MP4_DEMUX_ERROR: missing stbl');
    const stblStart = stbl.start + stbl.headerSize;
    const stblEnd = stbl.end;

    // 1. stsd -> avc1 -> avcC
    const stsd = findChildBox(buf, stblStart, stblEnd, 'stsd');
    if (!stsd) throw new Error('MP4_DEMUX_ERROR: missing stsd');
    const entryStart = stsd.start + stsd.headerSize + 8; // skip version/flags(4) + entry_count(4)
    const visualBox = readBoxHeader(buf, entryStart, stsd.end);
    if (!visualBox || (visualBox.type !== 'avc1' && visualBox.type !== 'avc3')) {
      throw new Error(`MP4_DEMUX_ERROR: unsupported video sample entry ${visualBox?.type}`);
    }
    const visualPayload = visualBox.start + visualBox.headerSize;
    const codedWidth = buf.readUInt16BE(visualPayload + 24);
    const codedHeight = buf.readUInt16BE(visualPayload + 26);
    const avcC = findChildBox(buf, visualPayload + 78, visualBox.end, 'avcC');
    if (!avcC) throw new Error('MP4_DEMUX_ERROR: missing avcC');
    const avcCBytes = buf.subarray(avcC.start + avcC.headerSize, avcC.end);
    const profileHex = avcCBytes[1].toString(16).padStart(2, '0');
    const compatHex = avcCBytes[2].toString(16).padStart(2, '0');
    const levelHex = avcCBytes[3].toString(16).padStart(2, '0');
    const codec = `avc1.${profileHex}${compatHex}${levelHex}`;
    const descriptionBase64 = avcCBytes.toString('base64');

    // 2. stsz (sample sizes)
    const stsz = findChildBox(buf, stblStart, stblEnd, 'stsz');
    if (!stsz) throw new Error('MP4_DEMUX_ERROR: missing stsz');
    const stszStart = stsz.start + stsz.headerSize;
    const uniformSampleSize = buf.readUInt32BE(stszStart + 4);
    const sampleCount = buf.readUInt32BE(stszStart + 8);
    const sizes: number[] = new Array(sampleCount);
    for (let i = 0; i < sampleCount; i++) {
      sizes[i] = uniformSampleSize !== 0 ? uniformSampleSize : buf.readUInt32BE(stszStart + 12 + i * 4);
    }

    // 3. stts (decode durations)
    const stts = findChildBox(buf, stblStart, stblEnd, 'stts');
    if (!stts) throw new Error('MP4_DEMUX_ERROR: missing stts');
    const sttsStart = stts.start + stts.headerSize;
    const sttsCount = buf.readUInt32BE(sttsStart + 4);
    const dtsTicks: number[] = new Array(sampleCount);
    const durTicks: number[] = new Array(sampleCount);
    let sIdx = 0;
    let curDts = 0;
    for (let i = 0; i < sttsCount && sIdx < sampleCount; i++) {
      const cnt = buf.readUInt32BE(sttsStart + 8 + i * 8);
      const delta = buf.readUInt32BE(sttsStart + 12 + i * 8);
      for (let j = 0; j < cnt && sIdx < sampleCount; j++) {
        dtsTicks[sIdx] = curDts;
        durTicks[sIdx] = delta;
        curDts += delta;
        sIdx++;
      }
    }

    // 4. ctts (optional composition time offsets for B-frame reordering)
    const ctts = findChildBox(buf, stblStart, stblEnd, 'ctts');
    const ctsOffsets: number[] = new Array(sampleCount).fill(0);
    if (ctts) {
      const cttsStart = ctts.start + ctts.headerSize;
      const cttsVersion = buf.readUInt8(cttsStart);
      const cttsCount = buf.readUInt32BE(cttsStart + 4);
      let cIdx = 0;
      for (let i = 0; i < cttsCount && cIdx < sampleCount; i++) {
        const cnt = buf.readUInt32BE(cttsStart + 8 + i * 8);
        const off = cttsVersion === 1
          ? buf.readInt32BE(cttsStart + 12 + i * 8)
          : buf.readUInt32BE(cttsStart + 12 + i * 8);
        for (let j = 0; j < cnt && cIdx < sampleCount; j++) {
          ctsOffsets[cIdx++] = off;
        }
      }
    }

    // 5. stss (sync/IDR keyframes, 1-based)
    const stss = findChildBox(buf, stblStart, stblEnd, 'stss');
    const keySet = new Set<number>();
    if (stss) {
      const stssStart = stss.start + stss.headerSize;
      const stssCount = buf.readUInt32BE(stssStart + 4);
      for (let i = 0; i < stssCount; i++) {
        keySet.add(buf.readUInt32BE(stssStart + 8 + i * 4) - 1);
      }
    } else {
      for (let i = 0; i < sampleCount; i++) keySet.add(i);
    }

    // 6. stco / co64 (chunk offsets) + stsc (sample-to-chunk)
    const stco = findChildBox(buf, stblStart, stblEnd, 'stco');
    const co64 = findChildBox(buf, stblStart, stblEnd, 'co64');
    const chunkOffsets: number[] = [];
    if (stco) {
      const stcoStart = stco.start + stco.headerSize;
      const cnt = buf.readUInt32BE(stcoStart + 4);
      for (let i = 0; i < cnt; i++) chunkOffsets.push(buf.readUInt32BE(stcoStart + 8 + i * 4));
    } else if (co64) {
      const co64Start = co64.start + co64.headerSize;
      const cnt = buf.readUInt32BE(co64Start + 4);
      for (let i = 0; i < cnt; i++) chunkOffsets.push(Number(buf.readBigUInt64BE(co64Start + 8 + i * 8)));
    } else {
      throw new Error('MP4_DEMUX_ERROR: missing stco/co64');
    }

    const stsc = findChildBox(buf, stblStart, stblEnd, 'stsc');
    if (!stsc) throw new Error('MP4_DEMUX_ERROR: missing stsc');
    const stscStart = stsc.start + stsc.headerSize;
    const stscCount = buf.readUInt32BE(stscStart + 4);
    const stscEntries: Array<{ firstChunk: number; samplesPerChunk: number }> = [];
    for (let i = 0; i < stscCount; i++) {
      stscEntries.push({
        firstChunk: buf.readUInt32BE(stscStart + 8 + i * 12),
        samplesPerChunk: buf.readUInt32BE(stscStart + 12 + i * 12)
      });
    }

    const sampleOffsets: number[] = new Array(sampleCount);
    let sampleCursor = 0;
    let stscIdx = 0;
    for (let c = 0; c < chunkOffsets.length && sampleCursor < sampleCount; c++) {
      const chunkNum1Based = c + 1;
      while (stscIdx + 1 < stscEntries.length && stscEntries[stscIdx + 1].firstChunk <= chunkNum1Based) {
        stscIdx++;
      }
      const nInChunk = stscEntries[stscIdx].samplesPerChunk;
      let byteOff = chunkOffsets[c];
      for (let k = 0; k < nInChunk && sampleCursor < sampleCount; k++) {
        sampleOffsets[sampleCursor] = byteOff;
        byteOff += sizes[sampleCursor];
        sampleCursor++;
      }
    }

    const minCts = ctsOffsets.length > 0 ? Math.min(...ctsOffsets) : 0;
    const rawPts = dtsTicks.map((d, idx) => d + ctsOffsets[idx] - minCts);
    const ptsOrder = rawPts
      .map((pts, decodeIndex) => ({ pts, decodeIndex }))
      .sort((a, b) => a.pts - b.pts);

    const presentationIndexByDecode = new Array<number>(sampleCount);
    const ptsOrderToDecodeIndex = new Array<number>(sampleCount);
    ptsOrder.forEach((item, pIdx) => {
      presentationIndexByDecode[item.decodeIndex] = pIdx;
      ptsOrderToDecodeIndex[pIdx] = item.decodeIndex;
    });

    const avgDurTicks = curDts > 0 ? curDts / sampleCount : timescale / 60;
    const fps = Math.round(timescale / avgDurTicks);

    const samples: Mp4SampleEntry[] = new Array(sampleCount);
    for (let i = 0; i < sampleCount; i++) {
      const pIdx = presentationIndexByDecode[i];
      // Canonical integer-microsecond presentation timestamp on discrete frame grid
      const ptsUs = Math.round((pIdx * 1_000_000) / fps);
      const durationUs = Math.round((durTicks[i] * 1_000_000) / timescale);
      samples[i] = {
        decodeIndex: i,
        presentationIndex: pIdx,
        ptsUs,
        durationUs,
        isKey: keySet.has(i),
        offset: sampleOffsets[i],
        size: sizes[i]
      };
    }

    return {
      codec,
      descriptionBase64,
      codedWidth,
      codedHeight,
      timescale,
      fps,
      totalFrames: sampleCount,
      samples,
      ptsOrderToDecodeIndex
    };
  }

  throw new Error(`MP4_DEMUX_ERROR: no video track found in ${filePath}`);
}
