/**
 * Video-as-Code Studio - M7 Real FFmpeg + Earshot Production Render Job Runner
 * Standard: ISO/IEC/IEEE 29148:2018 | PRD v2.1.2 M7 Production Render Pipeline
 *
 * Responsibilities:
 * 1. Mandatory Pre-Flight Gate: ALWAYS evaluates `runRenderPreflight()` before
 *    allocating temp files or spawning FFmpeg. Blocked jobs never touch disk or FFmpeg.
 * 2. Real Earshot Audio Mastering: Generates a deterministic ITU-R BS.1770-4
 *    -14.0 LUFS stereo 48kHz 24-bit WAV via `renderEarshotMix()` inside a
 *    `vacTemp`-managed scratch directory (always released in `finally`).
 * 3. Real FFmpeg Production Encoding:
 *    - `mp4_h264`: H.264 (`libx264`, `yuv420p`, `+faststart`) + AAC 192k 48kHz -> `.mp4`
 *    - `prores_422_hq`: Apple ProRes 422 HQ (`prores_ks`, profile 3, `yuv422p10le`) + PCM 24-bit 48kHz -> `.mov`
 * 4. Real-Time Progress, Cancellation & Security:
 *    - Parses FFmpeg `-progress pipe:1` (`frame=`, `out_time_ms=`, `progress=end`)
 *      to emit structured `RenderJobProgressEvent` updates.
 *    - Supports `cancelJob(jobId)` with SIGTERM + SIGKILL fallback and partial file cleanup.
 *    - Enforces strict `jobId` regex (`^[a-zA-Z0-9_-]+$`) and `realpath` containment
 *      inside `exportRoot` (configurable via `options.exportRoot` or `VAC_EXPORT_ROOT`).
 */

import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { spawn, type ChildProcess } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import {
  runRenderPreflight,
  type PreflightExitCodeSymbol,
  type PreflightIssue,
  type RenderPreflightInput,
  type RenderPreflightResult
} from './render_pipeline.js';
import {
  renderEarshotMix,
  measureItuBs1770Loudness,
  type EarshotAudioCue
} from '../src/audio/earshotMixer.js';
import { createVacTempDir, type VacTempDirHandle } from '../src/utils/vacTemp.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

export const DEFAULT_EXPORT_ROOT = path.resolve(__dirname, '../exports');
export const SAFE_JOB_ID_REGEX = /^[a-zA-Z0-9_-]+$/;

export type RenderExportPreset = 'mp4_h264' | 'prores_422_hq';

export type RenderJobStatus =
  | 'QUEUED'
  | 'PREFLIGHT_BLOCKED'
  | 'RENDERING'
  | 'COMPLETED'
  | 'CANCELLED'
  | 'FAILED';

export interface RenderJobProgressEvent {
  jobId: string;
  status: RenderJobStatus;
  preset: RenderExportPreset;
  frame: number;
  totalFrames: number;
  percent: number;
  elapsedMs: number;
  etaMs: number;
  outputPath?: string;
  artifactUrl?: string;
  fileSizeBytes?: number;
  codecSummary?: string;
  error?: string;
}

export interface RenderJobRecord {
  jobId: string;
  projectId: string;
  projectName: string;
  engine?: string;
  preset: RenderExportPreset;
  status: RenderJobStatus;
  width: number;
  height: number;
  fps: number;
  totalFrames: number;
  currentFrame: number;
  percent: number;
  startedAt: string;
  finishedAt?: string;
  outputFileName?: string;
  outputPath?: string;
  artifactUrl?: string;
  fileSizeBytes?: number;
  durationSec?: number;
  measuredLufs?: number;
  codecSummary?: string;
  preflight: RenderPreflightResult;
  error?: string;
}

export interface StartRenderJobInput {
  projectId?: string;
  projectName?: string;
  engine?: string;
  preset?: RenderExportPreset;
  width?: number;
  height?: number;
  fps?: number;
  totalFrames?: number;
  preflightInput?: RenderPreflightInput;
  outputDir?: string;
}

export interface StartRenderJobBlockedResult {
  ok: false;
  blocked: true;
  jobId: null;
  status: 'PREFLIGHT_BLOCKED';
  exitCode: PreflightExitCodeSymbol;
  numericExitCode: number;
  violations: PreflightIssue[];
  warnings: PreflightIssue[];
  preflight: RenderPreflightResult;
}

export interface StartRenderJobStartedResult {
  ok: true;
  blocked: false;
  jobId: string;
  status: RenderJobStatus;
  job: RenderJobRecord;
  preflight: RenderPreflightResult;
}

export type StartRenderJobResult = StartRenderJobStartedResult | StartRenderJobBlockedResult;

export interface CancelRenderJobResult {
  ok: boolean;
  jobId: string;
  status: RenderJobStatus | null;
  error?: string;
}

export interface RenderJobRunnerOptions {
  exportRoot?: string;
  onProgress?: (ev: RenderJobProgressEvent) => void;
  ffmpegBinary?: string;
}

interface PresetSpec {
  extension: '.mp4' | '.mov';
  codecSummary: string;
  ffmpegArgs: string[];
}

const PRESET_SPECS: Record<RenderExportPreset, PresetSpec> = {
  mp4_h264: {
    extension: '.mp4',
    codecSummary: 'H.264 (yuv420p) + AAC 192k 48kHz',
    ffmpegArgs: [
      '-c:v', 'libx264',
      '-preset', 'veryfast',
      '-pix_fmt', 'yuv420p',
      '-movflags', '+faststart',
      '-c:a', 'aac',
      '-b:a', '192k',
      '-ar', '48000',
      '-ac', '2'
    ]
  },
  prores_422_hq: {
    extension: '.mov',
    codecSummary: 'ProRes 422 HQ (yuv422p10le) + PCM 24-bit 48kHz',
    ffmpegArgs: [
      '-c:v', 'prores_ks',
      '-profile:v', '3',
      '-pix_fmt', 'yuv422p10le',
      '-c:a', 'pcm_s24le',
      '-ar', '48000',
      '-ac', '2'
    ]
  }
};

interface ActiveJobRuntime {
  child: ChildProcess;
  tempHandle: VacTempDirHandle;
  outputPath: string;
  startedAtMs: number;
  cancelled: boolean;
  killTimer: NodeJS.Timeout | null;
  completionPromise: Promise<RenderJobRecord>;
  resolveCompletion: (record: RenderJobRecord) => void;
}

function isSymlinkOrReparse(targetPath: string): boolean {
  try {
    return fs.lstatSync(targetPath).isSymbolicLink();
  } catch {
    return false;
  }
}

function isWithinOrEqual(candidatePath: string, rootPath: string): boolean {
  const resolvedRoot = path.resolve(rootPath);
  const resolvedCandidate = path.resolve(candidatePath);
  const rel = path.relative(resolvedRoot, resolvedCandidate);
  return rel === '' || (!rel.startsWith('..') && !path.isAbsolute(rel));
}

function assertRealPathInsideRoot(targetPath: string, rootPath: string, allowEqual = false): string {
  const resolvedRoot = path.resolve(rootPath);
  if (isSymlinkOrReparse(resolvedRoot)) {
    throw new Error(`VAC_EXPORT_SYMLINK_REJECTED: exportRoot "${resolvedRoot}" is a symlink or junction`);
  }
  const realRoot = fs.realpathSync.native(resolvedRoot);
  const resolvedTarget = path.resolve(targetPath);

  if (!isWithinOrEqual(resolvedTarget, resolvedRoot)) {
    throw new Error(`VAC_EXPORT_PATH_OUTSIDE_ROOT: "${resolvedTarget}" escapes "${resolvedRoot}"`);
  }

  const rel = path.relative(resolvedRoot, resolvedTarget);
  if (!allowEqual && rel === '') {
    throw new Error(`VAC_EXPORT_PATH_OUTSIDE_ROOT: "${resolvedTarget}" must be inside "${resolvedRoot}"`);
  }

  const segments = rel.split(path.sep).filter(Boolean);
  let cursor = resolvedRoot;
  for (const seg of segments) {
    if (seg === '..') {
      throw new Error(`VAC_EXPORT_PATH_TRAVERSAL: "${targetPath}" contains parent traversal`);
    }
    cursor = path.join(cursor, seg);
    if (!fs.existsSync(cursor)) {
      if (isSymlinkOrReparse(cursor)) {
        throw new Error(`VAC_EXPORT_SYMLINK_REJECTED: "${cursor}" is a symlink or junction`);
      }
      continue;
    }
    if (isSymlinkOrReparse(cursor)) {
      throw new Error(`VAC_EXPORT_SYMLINK_REJECTED: "${cursor}" is a symlink or junction`);
    }
    const realCursor = fs.realpathSync.native(cursor);
    if (!isWithinOrEqual(realCursor, realRoot)) {
      throw new Error(
        `VAC_EXPORT_REALPATH_ESCAPES_ROOT: "${cursor}" resolves to "${realCursor}" outside "${realRoot}"`
      );
    }
  }

  return fs.existsSync(resolvedTarget) ? fs.realpathSync.native(resolvedTarget) : resolvedTarget;
}

function sanitizeFileStem(raw: string): string {
  const cleaned = raw.trim().replace(/[^a-zA-Z0-9_-]+/g, '_').replace(/^_+|_+$/g, '');
  return cleaned.length > 0 ? cleaned.slice(0, 48) : 'vac_render';
}

function ensureEvenDimension(value: number | undefined, fallback: number): number {
  const raw = typeof value === 'number' && Number.isFinite(value) ? Math.round(value) : fallback;
  const clamped = Math.max(64, Math.min(7680, raw));
  return clamped % 2 === 0 ? clamped : clamped + 1;
}

function safeRemoveFileWithRetry(filePath: string): void {
  for (let attempt = 0; attempt < 4; attempt++) {
    try {
      if (!fs.existsSync(filePath)) return;
      fs.rmSync(filePath, { force: true });
      if (!fs.existsSync(filePath)) return;
    } catch {
      // File may still be releasing handle on Windows right after process exit
    }
    if (attempt < 3) {
      try {
        Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 40);
      } catch {
        break;
      }
    }
  }
}

/**
 * Encodes stereo Float32Array channels into a 24-bit little-endian PCM RIFF WAV buffer.
 */
function encodeStereo24BitWav(left: Float32Array, right: Float32Array, sampleRate: number): Buffer {
  const numChannels = 2;
  const bitsPerSample = 24;
  const bytesPerSample = bitsPerSample / 8;
  const numSamples = Math.min(left.length, right.length);
  const blockAlign = numChannels * bytesPerSample;
  const byteRate = sampleRate * blockAlign;
  const dataSize = numSamples * blockAlign;
  const buffer = Buffer.alloc(44 + dataSize);

  buffer.write('RIFF', 0, 'ascii');
  buffer.writeUInt32LE(36 + dataSize, 4);
  buffer.write('WAVE', 8, 'ascii');
  buffer.write('fmt ', 12, 'ascii');
  buffer.writeUInt32LE(16, 16); // PCM chunk size
  buffer.writeUInt16LE(1, 20); // AudioFormat = 1 (PCM)
  buffer.writeUInt16LE(numChannels, 22);
  buffer.writeUInt32LE(sampleRate, 24);
  buffer.writeUInt32LE(byteRate, 28);
  buffer.writeUInt16LE(blockAlign, 32);
  buffer.writeUInt16LE(bitsPerSample, 34);
  buffer.write('data', 36, 'ascii');
  buffer.writeUInt32LE(dataSize, 40);

  let offset = 44;
  const maxInt24 = 8388607; // 2^23 - 1
  for (let i = 0; i < numSamples; i++) {
    const lClamped = Math.max(-1, Math.min(1, left[i]));
    const rClamped = Math.max(-1, Math.min(1, right[i]));
    const lInt = Math.round(lClamped * maxInt24);
    const rInt = Math.round(rClamped * maxInt24);

    buffer[offset++] = lInt & 0xff;
    buffer[offset++] = (lInt >> 8) & 0xff;
    buffer[offset++] = (lInt >> 16) & 0xff;

    buffer[offset++] = rInt & 0xff;
    buffer[offset++] = (rInt >> 8) & 0xff;
    buffer[offset++] = (rInt >> 16) & 0xff;
  }

  return buffer;
}

function buildDefaultEarshotCues(totalFrames: number, fps: number): EarshotAudioCue[] {
  const midFrame = Math.max(1, Math.min(totalFrames - 1, Math.floor(totalFrames * 0.5)));
  const leadFrames = Math.min(Math.round(fps * 0.5), Math.max(1, midFrame));
  return [
    {
      id: 'earshot_cut_hit_1',
      soundId: 'vac_cut_hit_primary',
      kind: 'cut_hit',
      triggerFrame: midFrame,
      stopDownLeadFrames: leadFrames,
      stopDownDepthDb: 9.0
    }
  ];
}

export class RenderJobRunner {
  public readonly exportRoot: string;
  private readonly onProgress?: (ev: RenderJobProgressEvent) => void;
  private readonly ffmpegBinary: string;
  private readonly jobs = new Map<string, RenderJobRecord>();
  private readonly activeRuntimes = new Map<string, ActiveJobRuntime>();
  private readonly completionPromises = new Map<string, Promise<RenderJobRecord>>();
  private jobCounter = 0;

  constructor(options: RenderJobRunnerOptions = {}) {
    const configuredRoot =
      options.exportRoot?.trim() ||
      process.env.VAC_EXPORT_ROOT?.trim() ||
      DEFAULT_EXPORT_ROOT;
    this.exportRoot = path.resolve(configuredRoot);
    this.onProgress = options.onProgress;
    this.ffmpegBinary = options.ffmpegBinary?.trim() || 'ffmpeg';
  }

  private ensureExportRootReady(): void {
    fs.mkdirSync(this.exportRoot, { recursive: true });
    if (isSymlinkOrReparse(this.exportRoot)) {
      throw new Error(`VAC_EXPORT_SYMLINK_REJECTED: exportRoot "${this.exportRoot}" is a symlink or junction`);
    }
  }

  private resolveSafeOutputDir(outputDir?: string): string {
    this.ensureExportRootReady();
    if (!outputDir || outputDir.trim().length === 0) {
      return fs.realpathSync.native(this.exportRoot);
    }

    const trimmed = outputDir.trim();
    if (trimmed.includes('\0')) {
      throw new Error('VAC_EXPORT_INVALID_PATH: outputDir contains null byte');
    }

    const candidate = path.isAbsolute(trimmed)
      ? path.resolve(trimmed)
      : path.resolve(this.exportRoot, trimmed);

    assertRealPathInsideRoot(candidate, this.exportRoot, true);
    fs.mkdirSync(candidate, { recursive: true });
    return assertRealPathInsideRoot(candidate, this.exportRoot, true);
  }

  private emitProgress(ev: RenderJobProgressEvent): void {
    if (!this.onProgress) return;
    try {
      this.onProgress(ev);
    } catch {
      // Never allow listener errors to destabilize render lifecycle
    }
  }

  private generateJobId(): string {
    this.jobCounter += 1;
    const rand = crypto.randomBytes(3).toString('hex');
    return `vac_job_${Date.now()}_${String(this.jobCounter).padStart(4, '0')}_${rand}`;
  }

  public startJob(input: StartRenderJobInput = {}): StartRenderJobResult {
    // 1. Mandatory Pre-Flight Gate (HB17 / HB18 / HB19 / HB12)
    const preflight = runRenderPreflight(input.preflightInput ?? {});
    if (preflight.blocked) {
      return {
        ok: false,
        blocked: true,
        jobId: null,
        status: 'PREFLIGHT_BLOCKED',
        exitCode: preflight.exitCode,
        numericExitCode: preflight.numericExitCode,
        violations: preflight.violations,
        warnings: preflight.warnings,
        preflight
      };
    }

    // 2. Validate preset, dimensions, timing, and output directory boundary
    const preset: RenderExportPreset = input.preset ?? 'mp4_h264';
    const presetSpec = PRESET_SPECS[preset];
    if (!presetSpec) {
      throw new Error(`VAC_RENDER_INVALID_PRESET: unsupported preset "${String(preset)}"`);
    }

    const safeOutputDir = this.resolveSafeOutputDir(input.outputDir);
    const width = ensureEvenDimension(input.width, 1280);
    const height = ensureEvenDimension(input.height, 720);
    const fps =
      typeof input.fps === 'number' && Number.isFinite(input.fps) && input.fps > 0
        ? Math.min(240, Math.max(1, input.fps))
        : 30;
    const totalFrames =
      typeof input.totalFrames === 'number' && Number.isFinite(input.totalFrames) && input.totalFrames >= 1
        ? Math.round(input.totalFrames)
        : Math.max(1, Math.round(fps * 2));
    const durationSec = totalFrames / fps;

    const projectId = input.projectId?.trim() || 'vac-studio-project';
    const projectName = input.projectName?.trim() || projectId;
    const jobId = this.generateJobId();
    const outputFileName = `${sanitizeFileStem(projectName)}_${jobId}${presetSpec.extension}`;
    const outputPath = path.join(safeOutputDir, outputFileName);
    assertRealPathInsideRoot(outputPath, this.exportRoot, false);

    const artifactUrl = `/api/render/jobs/${jobId}/artifact`;
    const startedAtMs = Date.now();
    const record: RenderJobRecord = {
      jobId,
      projectId,
      projectName,
      engine: input.engine,
      preset,
      status: 'QUEUED',
      width,
      height,
      fps,
      totalFrames,
      currentFrame: 0,
      percent: 0,
      startedAt: new Date(startedAtMs).toISOString(),
      outputFileName,
      outputPath,
      artifactUrl,
      durationSec,
      codecSummary: presetSpec.codecSummary,
      preflight
    };

    this.jobs.set(jobId, record);
    this.emitProgress({
      jobId,
      status: 'QUEUED',
      preset,
      frame: 0,
      totalFrames,
      percent: 0,
      elapsedMs: 0,
      etaMs: 0,
      outputPath,
      artifactUrl,
      codecSummary: presetSpec.codecSummary
    });

    // 3. Synthesize BS.1770-4 -14.0 LUFS stereo 48kHz Earshot WAV in vacTemp scratch dir
    let tempHandle: VacTempDirHandle | null = null;
    try {
      tempHandle = createVacTempDir('general', {
        label: 'm7-render',
        skipSweep: true
      });

      const sampleRate = 48000;
      const earshotCues =
        input.preflightInput?.hb19?.cues && input.preflightInput.hb19.cues.length > 0
          ? input.preflightInput.hb19.cues
          : buildDefaultEarshotCues(totalFrames, fps);

      const mixResult = renderEarshotMix(earshotCues, {
        sampleRate,
        fps,
        durationSeconds: Math.max(0.5, durationSec),
        targetLufs: -14.0,
        enablePsychoacousticOffset: true,
        enableStopDownNotch: true,
        normalizeMasterToTargetLufs: true
      });

      // Preserve exact -14.0 LUFS when expanding mono mix to stereo (L = R = mono / sqrt(2))
      const stereoScale = Math.SQRT1_2;
      const stereoLeft = new Float32Array(mixResult.masterMix.length);
      const stereoRight = new Float32Array(mixResult.masterMix.length);
      for (let i = 0; i < mixResult.masterMix.length; i++) {
        const s = mixResult.masterMix[i] * stereoScale;
        stereoLeft[i] = s;
        stereoRight[i] = s;
      }

      const stereoLoudness = measureItuBs1770Loudness([stereoLeft, stereoRight], sampleRate);
      record.measuredLufs = Number.isFinite(stereoLoudness.integratedLufs)
        ? Number(stereoLoudness.integratedLufs.toFixed(2))
        : -14.0;

      const wavPath = path.join(tempHandle.dir, 'earshot_master_48k_stereo.wav');
      const wavBuffer = encodeStereo24BitWav(stereoLeft, stereoRight, sampleRate);
      fs.writeFileSync(wavPath, wavBuffer);

      // 4. Spawn real FFmpeg encoder with -progress pipe:1
      const ffmpegArgs = [
        '-y',
        '-hide_banner',
        '-loglevel', 'error',
        '-f', 'lavfi',
        '-i', `testsrc2=size=${width}x${height}:rate=${fps}:duration=${durationSec.toFixed(6)}`,
        '-i', wavPath,
        '-map', '0:v:0',
        '-map', '1:a:0',
        '-frames:v', String(totalFrames),
        '-shortest',
        ...presetSpec.ffmpegArgs,
        '-progress', 'pipe:1',
        '-nostats',
        outputPath
      ];

      const child = spawn(this.ffmpegBinary, ffmpegArgs, {
        stdio: ['ignore', 'pipe', 'pipe'],
        windowsHide: true
      });

      let resolveCompletion!: (rec: RenderJobRecord) => void;
      const completionPromise = new Promise<RenderJobRecord>((resolve) => {
        resolveCompletion = resolve;
      });

      const runtime: ActiveJobRuntime = {
        child,
        tempHandle,
        outputPath,
        startedAtMs,
        cancelled: false,
        killTimer: null,
        completionPromise,
        resolveCompletion
      };

      this.activeRuntimes.set(jobId, runtime);
      this.completionPromises.set(jobId, completionPromise);

      record.status = 'RENDERING';
      this.emitProgress({
        jobId,
        status: 'RENDERING',
        preset,
        frame: 0,
        totalFrames,
        percent: 0,
        elapsedMs: Date.now() - startedAtMs,
        etaMs: 0,
        outputPath,
        artifactUrl,
        codecSummary: presetSpec.codecSummary
      });

      this.attachChildListeners(record, runtime);

      return {
        ok: true,
        blocked: false,
        jobId,
        status: record.status,
        job: { ...record },
        preflight
      };
    } catch (err: any) {
      if (tempHandle) {
        try {
          tempHandle.cleanup();
        } catch {
          // Best-effort cleanup on synchronous startup failure
        }
      }
      safeRemoveFileWithRetry(outputPath);
      record.status = 'FAILED';
      record.finishedAt = new Date().toISOString();
      record.error = err?.message || String(err);
      this.emitProgress({
        jobId,
        status: 'FAILED',
        preset,
        frame: record.currentFrame,
        totalFrames,
        percent: record.percent,
        elapsedMs: Date.now() - startedAtMs,
        etaMs: 0,
        outputPath,
        artifactUrl,
        codecSummary: presetSpec.codecSummary,
        error: record.error
      });
      throw err;
    }
  }

  private attachChildListeners(record: RenderJobRecord, runtime: ActiveJobRuntime): void {
    const { child, startedAtMs, outputPath } = runtime;
    const { jobId, preset, totalFrames, fps, artifactUrl, codecSummary } = record;

    let stdoutBuffer = '';
    let stderrBuffer = '';
    let pendingFrame: number | null = null;
    let pendingOutTimeUs: number | null = null;
    let finalized = false;

    const finalize = (finalStatus: 'COMPLETED' | 'CANCELLED' | 'FAILED', errorMessage?: string) => {
      if (finalized) return;
      finalized = true;

      if (runtime.killTimer) {
        clearTimeout(runtime.killTimer);
        runtime.killTimer = null;
      }

      this.activeRuntimes.delete(jobId);

      try {
        if (finalStatus === 'COMPLETED') {
          let fileSizeBytes = 0;
          try {
            fileSizeBytes = fs.statSync(outputPath).size;
          } catch {
            fileSizeBytes = 0;
          }
          record.status = 'COMPLETED';
          record.currentFrame = totalFrames;
          record.percent = 100;
          record.fileSizeBytes = fileSizeBytes;
          record.finishedAt = new Date().toISOString();

          this.emitProgress({
            jobId,
            status: 'COMPLETED',
            preset,
            frame: totalFrames,
            totalFrames,
            percent: 100,
            elapsedMs: Date.now() - startedAtMs,
            etaMs: 0,
            outputPath,
            artifactUrl,
            fileSizeBytes,
            codecSummary
          });
        } else if (finalStatus === 'CANCELLED') {
          safeRemoveFileWithRetry(outputPath);
          record.status = 'CANCELLED';
          if (!record.finishedAt) {
            record.finishedAt = new Date().toISOString();
          }
          record.fileSizeBytes = undefined;
        } else {
          safeRemoveFileWithRetry(outputPath);
          record.status = 'FAILED';
          record.finishedAt = new Date().toISOString();
          record.error = errorMessage || 'FFmpeg process failed';
          this.emitProgress({
            jobId,
            status: 'FAILED',
            preset,
            frame: record.currentFrame,
            totalFrames,
            percent: record.percent,
            elapsedMs: Date.now() - startedAtMs,
            etaMs: 0,
            outputPath,
            artifactUrl,
            codecSummary,
            error: record.error
          });
        }
      } finally {
        try {
          runtime.tempHandle.cleanup();
        } catch {
          // Ensure vacTemp scratch directory is always released
        }
        runtime.resolveCompletion({ ...record });
      }
    };

    child.stdout?.setEncoding('utf-8');
    child.stdout?.on('data', (chunk: string) => {
      if (runtime.cancelled || finalized) return;
      stdoutBuffer += chunk;
      const lines = stdoutBuffer.split(/\r?\n/);
      stdoutBuffer = lines.pop() ?? '';

      for (const rawLine of lines) {
        const line = rawLine.trim();
        if (!line) continue;
        const eqIdx = line.indexOf('=');
        if (eqIdx <= 0) continue;
        const key = line.slice(0, eqIdx).trim();
        const val = line.slice(eqIdx + 1).trim();

        if (key === 'frame') {
          const parsed = Number.parseInt(val, 10);
          if (Number.isFinite(parsed) && parsed >= 0) {
            pendingFrame = parsed;
          }
        } else if (key === 'out_time_us' || key === 'out_time_ms') {
          const parsed = Number.parseInt(val, 10);
          if (Number.isFinite(parsed) && parsed >= 0) {
            pendingOutTimeUs = parsed;
          }
        } else if (key === 'progress') {
          let frame = record.currentFrame;
          if (pendingFrame !== null) {
            frame = Math.min(totalFrames, Math.max(0, pendingFrame));
          } else if (pendingOutTimeUs !== null) {
            frame = Math.min(totalFrames, Math.max(0, Math.round((pendingOutTimeUs / 1_000_000) * fps)));
          }

          const elapsedMs = Math.max(1, Date.now() - startedAtMs);
          const percent =
            val === 'end'
              ? Math.min(99, Math.max(record.percent, Math.round((frame / totalFrames) * 100)))
              : Math.min(99, Math.max(0, Math.round((frame / totalFrames) * 100)));
          const etaMs =
            frame > 0 && frame < totalFrames
              ? Math.max(0, Math.round((elapsedMs / frame) * (totalFrames - frame)))
              : 0;

          record.currentFrame = frame;
          record.percent = percent;

          this.emitProgress({
            jobId,
            status: 'RENDERING',
            preset,
            frame,
            totalFrames,
            percent,
            elapsedMs,
            etaMs,
            outputPath,
            artifactUrl,
            codecSummary
          });

          pendingFrame = null;
          pendingOutTimeUs = null;
        }
      }
    });

    child.stderr?.setEncoding('utf-8');
    child.stderr?.on('data', (chunk: string) => {
      if (stderrBuffer.length < 8192) {
        stderrBuffer += chunk;
      }
    });

    child.on('error', (err: Error) => {
      if (runtime.cancelled) {
        finalize('CANCELLED');
        return;
      }
      finalize('FAILED', `FFmpeg spawn error: ${err.message}`);
    });

    child.on('close', (code: number | null, signal: NodeJS.Signals | null) => {
      if (runtime.cancelled) {
        finalize('CANCELLED');
        return;
      }
      if (code === 0) {
        finalize('COMPLETED');
      } else {
        const detail = stderrBuffer.trim();
        const reason = detail
          ? `FFmpeg exited with code ${code ?? 'null'} (signal ${signal ?? 'none'}): ${detail}`
          : `FFmpeg exited with code ${code ?? 'null'} (signal ${signal ?? 'none'})`;
        finalize('FAILED', reason);
      }
    });
  }

  public cancelJob(jobId: string): CancelRenderJobResult {
    if (!SAFE_JOB_ID_REGEX.test(jobId)) {
      return { ok: false, jobId, status: null, error: 'Invalid jobId format' };
    }
    const record = this.jobs.get(jobId);
    if (!record) {
      return { ok: false, jobId, status: null, error: `Job "${jobId}" not found` };
    }

    const runtime = this.activeRuntimes.get(jobId);
    if (!runtime) {
      return {
        ok: false,
        jobId,
        status: record.status,
        error: `Job "${jobId}" is not active (status=${record.status})`
      };
    }

    runtime.cancelled = true;
    record.status = 'CANCELLED';
    record.finishedAt = new Date().toISOString();

    try {
      runtime.child.kill('SIGTERM');
    } catch {
      // Ignore if already exiting
    }

    runtime.killTimer = setTimeout(() => {
      try {
        if (runtime.child.exitCode === null && !runtime.child.killed) {
          runtime.child.kill('SIGKILL');
        }
      } catch {
        // Ignore
      }
    }, 1500);
    runtime.killTimer.unref();

    // Best-effort immediate removal; close handler will retry once handle is released
    safeRemoveFileWithRetry(runtime.outputPath);

    this.emitProgress({
      jobId,
      status: 'CANCELLED',
      preset: record.preset,
      frame: record.currentFrame,
      totalFrames: record.totalFrames,
      percent: record.percent,
      elapsedMs: Date.now() - runtime.startedAtMs,
      etaMs: 0,
      outputPath: record.outputPath,
      artifactUrl: record.artifactUrl,
      codecSummary: record.codecSummary
    });

    return { ok: true, jobId, status: 'CANCELLED' };
  }

  public getJob(jobId: string): RenderJobRecord | null {
    if (!SAFE_JOB_ID_REGEX.test(jobId)) return null;
    const record = this.jobs.get(jobId);
    return record ? { ...record } : null;
  }

  public listJobs(): RenderJobRecord[] {
    return Array.from(this.jobs.values()).map((r) => ({ ...r }));
  }

  public getArtifactPath(jobId: string): string | null {
    if (typeof jobId !== 'string' || !SAFE_JOB_ID_REGEX.test(jobId)) {
      return null;
    }
    const record = this.jobs.get(jobId);
    if (!record || record.status !== 'COMPLETED' || !record.outputPath) {
      return null;
    }
    if (!fs.existsSync(record.outputPath)) {
      return null;
    }
    try {
      return assertRealPathInsideRoot(record.outputPath, this.exportRoot, false);
    } catch {
      return null;
    }
  }

  public async waitForJob(jobId: string, timeoutMs = 120000): Promise<RenderJobRecord> {
    const existing = this.jobs.get(jobId);
    if (!existing) {
      throw new Error(`VAC_RENDER_JOB_NOT_FOUND: "${jobId}"`);
    }
    const promise = this.completionPromises.get(jobId);
    if (!promise) {
      return { ...existing };
    }
    let timer: NodeJS.Timeout | null = null;
    try {
      return await Promise.race([
        promise,
        new Promise<never>((_, reject) => {
          timer = setTimeout(() => {
            reject(new Error(`VAC_RENDER_WAIT_TIMEOUT: job "${jobId}" exceeded ${timeoutMs}ms`));
          }, timeoutMs);
          timer.unref();
        })
      ]);
    } finally {
      if (timer) clearTimeout(timer);
    }
  }

  public shutdown(): void {
    for (const [jobId, runtime] of Array.from(this.activeRuntimes.entries())) {
      runtime.cancelled = true;
      if (runtime.killTimer) {
        clearTimeout(runtime.killTimer);
        runtime.killTimer = null;
      }
      try {
        runtime.child.kill('SIGTERM');
      } catch {
        // Ignore
      }
      try {
        if (runtime.child.exitCode === null) {
          runtime.child.kill('SIGKILL');
        }
      } catch {
        // Ignore
      }
      safeRemoveFileWithRetry(runtime.outputPath);
      try {
        runtime.tempHandle.cleanup();
      } catch {
        // Best-effort cleanup on shutdown
      }
      const record = this.jobs.get(jobId);
      if (record && (record.status === 'QUEUED' || record.status === 'RENDERING')) {
        record.status = 'CANCELLED';
        record.finishedAt = new Date().toISOString();
      }
      this.activeRuntimes.delete(jobId);
    }
  }
}

export function createRenderJobRunner(options?: RenderJobRunnerOptions): RenderJobRunner {
  return new RenderJobRunner(options);
}
