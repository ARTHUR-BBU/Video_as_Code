/**
 * Video-as-Code Studio - M7 Real FFmpeg MP4/ProRes Production Render & Export E2E Suite
 * Standard: ISO/IEC/IEEE 29148:2018 | Real Headless Chrome (CDP) + Live WS Daemon + Real FFmpeg/FFprobe
 *
 * Verifies all 5 M7 acceptance flows with zero mocked FFmpeg, disk, or browser assertions:
 *  - Flow 1: HB18 Pre-Flight Hard Block (30f dead-hold -> EXIT_CODE_HB18_LIVING_HOLD_VIOLATION, 0 files in VAC_EXPORT_ROOT)
 *  - Flow 2: Real MP4 H.264/AAC Export via UI + ffprobe + HTTP Range 206 + Chrome <video> Playback (readyState >= 2)
 *  - Flow 3: Real ProRes 422 HQ (.mov) Export + ffprobe (prores yuv422p10le + pcm_s24le 48kHz)
 *  - Flow 4: Live Mid-Flight Cancellation (900f job -> render.cancel -> CANCELLED + partial file deleted)
 *  - Flow 5: Artifact Security Negative Control (/api/exports/..%2F..%2Fpackage.json -> 400, nonexistent_id -> 404)
 *  - Global invariant: 0 console errors, 0 uncaught page errors
 */

import fs from 'node:fs';
import path from 'node:path';
import http from 'node:http';
import { execFileSync } from 'node:child_process';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { WebSocket } from 'ws';
import { launchStudio, type StudioInstance } from '../server/studio_launcher.js';
import { ChromeCdpHarness } from './chrome_cdp_harness.js';
import { createVacTempDir, type VacTempDirHandle } from '../src/utils/vacTemp.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

export interface M7FlowResult {
  flowId: string;
  name: string;
  passed: boolean;
  durationMs: number;
  metrics: Record<string, unknown>;
  error?: string;
}

export interface M7RenderE2ESummary {
  suiteId: 'M7-PRODUCTION-RENDER-EXPORT-E2E';
  standard: 'ISO/IEC/IEEE 29148:2018 (M7 Real Headless Chrome CDP + Real FFmpeg/FFprobe + Daemon WS/HTTP)';
  evaluatedAt: string;
  daemonPort: number;
  viewportUrl: string;
  uncaughtPageErrors: string[];
  consoleErrors: string[];
  flows: {
    flow1_hb18PreflightHardBlock: M7FlowResult;
    flow2_mp4UiExportFfprobeAndChromePlayback: M7FlowResult;
    flow3_prores422HqExportAndFfprobe: M7FlowResult;
    flow4_liveMidFlightCancellation: M7FlowResult;
    flow5_artifactSecurityNegativeControl: M7FlowResult;
  };
  passedFlows: number;
  totalFlows: number;
  verdict: 'PASSED' | 'FAILED';
  failureReason?: string;
}

interface JsonRpcMessage {
  jsonrpc: '2.0';
  id?: number | string | null;
  result?: any;
  error?: { code: number; message: string; data?: unknown };
  method?: string;
  params?: any;
}

class DaemonWsClient {
  private ws: WebSocket;
  private nextId = 1;
  private pending = new Map<
    number,
    { resolve: (val: any) => void; reject: (err: Error) => void; timer: NodeJS.Timeout }
  >();
  private notificationListeners = new Set<(method: string, params: any) => void>();

  private constructor(ws: WebSocket) {
    this.ws = ws;
    this.ws.on('message', (raw) => {
      try {
        const msg = JSON.parse(raw.toString()) as JsonRpcMessage;
        if (typeof msg.id === 'number' && this.pending.has(msg.id)) {
          const entry = this.pending.get(msg.id)!;
          clearTimeout(entry.timer);
          this.pending.delete(msg.id);
          if (msg.error) {
            entry.reject(new Error(`RPC Error [${msg.error.code}]: ${msg.error.message}`));
          } else {
            entry.resolve(msg.result);
          }
        } else if (typeof msg.method === 'string') {
          for (const listener of this.notificationListeners) {
            try {
              listener(msg.method, msg.params);
            } catch {
              // Ignore listener errors
            }
          }
        }
      } catch {
        // Ignore malformed frames
      }
    });
  }

  static async connect(wsUrl: string, timeoutMs = 5000): Promise<DaemonWsClient> {
    const ws = new WebSocket(wsUrl);
    await new Promise<void>((resolve, reject) => {
      const timer = setTimeout(() => {
        ws.terminate();
        reject(new Error(`WS_CONNECT_TIMEOUT: ${wsUrl}`));
      }, timeoutMs);
      ws.once('open', () => {
        clearTimeout(timer);
        resolve();
      });
      ws.once('error', (err) => {
        clearTimeout(timer);
        reject(err);
      });
    });
    return new DaemonWsClient(ws);
  }

  onNotification(cb: (method: string, params: any) => void): () => void {
    this.notificationListeners.add(cb);
    return () => this.notificationListeners.delete(cb);
  }

  call<T = any>(method: string, params: Record<string, unknown> = {}, timeoutMs = 15000): Promise<T> {
    const id = this.nextId++;
    return new Promise<T>((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pending.delete(id);
        reject(new Error(`RPC_TIMEOUT: ${method} (id=${id})`));
      }, timeoutMs);
      this.pending.set(id, { resolve, reject, timer });
      this.ws.send(JSON.stringify({ jsonrpc: '2.0', id, method, params }));
    });
  }

  close(): void {
    for (const entry of this.pending.values()) {
      clearTimeout(entry.timer);
      entry.reject(new Error('WS_CLOSED'));
    }
    this.pending.clear();
    this.notificationListeners.clear();
    try {
      this.ws.close();
    } catch {
      // Ignore
    }
  }
}

interface HttpProbeResult {
  statusCode: number;
  headers: http.IncomingHttpHeaders;
  body: Buffer;
}

function httpGetRaw(
  port: number,
  rawPath: string,
  headers: Record<string, string> = {}
): Promise<HttpProbeResult> {
  return new Promise((resolve, reject) => {
    const req = http.request(
      {
        hostname: '127.0.0.1',
        port,
        path: rawPath,
        method: 'GET',
        headers
      },
      (res) => {
        const chunks: Buffer[] = [];
        res.on('data', (chunk: Buffer) => chunks.push(chunk));
        res.on('end', () => {
          resolve({
            statusCode: res.statusCode ?? 0,
            headers: res.headers,
            body: Buffer.concat(chunks)
          });
        });
      }
    );
    req.on('error', reject);
    req.setTimeout(10000, () => {
      req.destroy(new Error(`HTTP_TIMEOUT: ${rawPath}`));
    });
    req.end();
  });
}

interface FfprobeStream {
  codec_type?: string;
  codec_name?: string;
  pix_fmt?: string;
  width?: number;
  height?: number;
  sample_rate?: string;
  channels?: number;
  duration?: string;
}

interface FfprobeOutput {
  streams?: FfprobeStream[];
  format?: {
    duration?: string;
    size?: string;
    format_name?: string;
  };
}

function runFfprobe(filePath: string): FfprobeOutput {
  const stdout = execFileSync(
    'ffprobe',
    ['-v', 'quiet', '-print_format', 'json', '-show_format', '-show_streams', filePath],
    { encoding: 'utf-8', timeout: 15000, windowsHide: true }
  );
  return JSON.parse(stdout) as FfprobeOutput;
}

async function waitForJobTerminalStatus(
  wsClient: DaemonWsClient,
  jobId: string,
  timeoutMs = 60000
): Promise<any> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    const status = await wsClient.call<any>('render.status', { jobId });
    if (
      status &&
      (status.status === 'COMPLETED' ||
        status.status === 'CANCELLED' ||
        status.status === 'FAILED')
    ) {
      return status;
    }
    await new Promise((r) => setTimeout(r, 120));
  }
  throw new Error(`JOB_WAIT_TIMEOUT: ${jobId} did not complete within ${timeoutMs}ms`);
}

function sleep(ms: number): Promise<void> {
  return new Promise((r) => setTimeout(r, ms));
}

export async function runM7RenderE2ESuite(): Promise<M7RenderE2ESummary> {
  console.log('\n' + '='.repeat(84));
  console.log('M7 REAL FFMPEG MP4/PRORES RENDER & EXPORT E2E SUITE (REAL CHROME CDP)');
  console.log('='.repeat(84));

  let tempExportDir: VacTempDirHandle | null = null;
  let studio: StudioInstance | null = null;
  let harness: ChromeCdpHarness | null = null;
  let wsClient: DaemonWsClient | null = null;

  const prevExportRoot = process.env.VAC_EXPORT_ROOT;
  const uncaughtPageErrors: string[] = [];
  const consoleErrors: string[] = [];

  try {
    // Allocate isolated VAC_EXPORT_ROOT under D:\VacTemp\audit\ via vacTemp
    tempExportDir = createVacTempDir('audit', { label: 'm7-e2e-exports' });
    const exportRootDir = path.join(tempExportDir.dir, 'exports');
    fs.mkdirSync(exportRootDir, { recursive: true });
    process.env.VAC_EXPORT_ROOT = exportRootDir;

    studio = await launchStudio({
      viewportPort: 8857,
      daemonStartPort: 9720
    });
    console.log(
      `[M7-E2E] Studio live: viewport=${studio.viewportUrl}, daemonPort=${studio.daemonPort}, exportRoot=${exportRootDir}`
    );

    wsClient = await DaemonWsClient.connect(`ws://127.0.0.1:${studio.daemonPort}/rpc`);

    harness = new ChromeCdpHarness(9231);
    await harness.connect(15000);

    harness.ws?.on('message', (raw) => {
      try {
        const msg = JSON.parse(raw.toString());
        if (msg.method === 'Runtime.exceptionThrown') {
          const details = msg.params?.exceptionDetails;
          const desc = details?.exception?.description || details?.text || 'Unknown exception';
          uncaughtPageErrors.push(String(desc));
        } else if (msg.method === 'Runtime.consoleAPICalled' && msg.params?.type === 'error') {
          const args = Array.isArray(msg.params?.args)
            ? msg.params.args.map((a: any) => a.value ?? a.description ?? '').join(' ')
            : 'console.error';
          consoleErrors.push(args);
        }
      } catch {
        // Ignore unrelated frames
      }
    });

    await harness.send('Emulation.setDeviceMetricsOverride', {
      width: 1440,
      height: 900,
      deviceScaleFactor: 1,
      mobile: false
    });

    await harness.navigate(studio.viewportUrl);
    await harness.waitForCondition(
      `Boolean(window.__VAC_STUDIO_READY__ && window.__VAC_TELEMETRY__ && window.__VAC_DISCOVERY_DONE__ && document.body.innerText.includes('Port ${studio.daemonPort} Connected'))`,
      15000,
      50
    );

    // ------------------------------------------------------------------------
    // Flow 1: HB18 Pre-Flight Hard Block (30f dead-hold -> blocked, 0 files)
    // ------------------------------------------------------------------------
    const f1Start = performance.now();
    let flow1: M7FlowResult;
    try {
      const deadFrameRgba = new Array(8 * 8 * 4).fill(42);
      const deadHoldFrames = Array.from({ length: 35 }, (_, idx) => ({
        frameIndex: idx,
        rgba: deadFrameRgba
      }));

      const blockRes = await wsClient.call<any>('render.start', {
        executeRender: true,
        preset: 'mp4_h264',
        projectId: 'm7_hb18_block_test',
        width: 640,
        height: 360,
        fps: 30,
        totalFrames: 60,
        preflightInput: {
          evaluatedAtFrame: 35,
          fps: 30,
          hb18: {
            width: 8,
            height: 8,
            frames: deadHoldFrames
          }
        }
      });

      const filesInExportRoot = fs.existsSync(exportRootDir)
        ? fs.readdirSync(exportRootDir)
        : [];

      const f1Pass =
        blockRes?.ok === false &&
        blockRes?.blocked === true &&
        blockRes?.status === 'PREFLIGHT_BLOCKED' &&
        blockRes?.exitCode === 'EXIT_CODE_HB18_LIVING_HOLD_VIOLATION' &&
        filesInExportRoot.length === 0;

      flow1 = {
        flowId: 'FLOW-1-HB18-PREFLIGHT-HARD-BLOCK',
        name: 'HB18 Pre-Flight Hard Block (30f Dead-Hold -> Blocked & 0 Files Written)',
        passed: f1Pass,
        durationMs: +(performance.now() - f1Start).toFixed(2),
        metrics: {
          ok: blockRes?.ok,
          blocked: blockRes?.blocked,
          status: blockRes?.status,
          exitCode: blockRes?.exitCode,
          numericExitCode: blockRes?.numericExitCode,
          exportRootFileCount: filesInExportRoot.length
        }
      };
    } catch (err: any) {
      flow1 = {
        flowId: 'FLOW-1-HB18-PREFLIGHT-HARD-BLOCK',
        name: 'HB18 Pre-Flight Hard Block (30f Dead-Hold -> Blocked & 0 Files Written)',
        passed: false,
        durationMs: +(performance.now() - f1Start).toFixed(2),
        metrics: {},
        error: err?.message ?? String(err)
      };
    }
    console.log(
      `[M7-E2E] Flow 1 (HB18 Hard Block): ${flow1.passed ? 'PASS' : 'FAIL'} (${flow1.durationMs}ms)`
    );

    // ------------------------------------------------------------------------
    // Flow 2: Real MP4 H.264/AAC Export via UI + ffprobe + HTTP Range 206 + Chrome <video> Playback
    // ------------------------------------------------------------------------
    const f2Start = performance.now();
    let flow2: M7FlowResult;
    try {
      // Open Export Pre-Flight Modal via TopCommandBar vac-render-btn
      await harness.evaluate(`document.querySelector('[data-testid="vac-render-btn"]')?.click()`);
      await harness.waitForCondition(
        `Boolean(document.querySelector('[data-testid="export-preset-mp4"]') && document.querySelector('[data-testid="export-start-btn"]'))`,
        8000,
        40
      );

      // Select MP4 H.264 preset
      await harness.evaluate(`document.querySelector('[data-testid="export-preset-mp4"]')?.click()`);

      // Install lightweight MutationObserver to catch export-progress-panel even if render finishes rapidly
      await harness.evaluate(`(() => {
        window.__M7_SAW_PROGRESS_PANEL__ = Boolean(document.querySelector('[data-testid="export-progress-panel"]'));
        const obs = new MutationObserver(() => {
          if (document.querySelector('[data-testid="export-progress-panel"]')) {
            window.__M7_SAW_PROGRESS_PANEL__ = true;
          }
        });
        obs.observe(document.body, { childList: true, subtree: true });
        window.__M7_PROGRESS_OBS__ = obs;
      })()`);

      // Click Start Production Export
      await harness.evaluate(`document.querySelector('[data-testid="export-start-btn"]')?.click()`);

      // Wait for export-artifact-card & export-playback-video to appear
      await harness.waitForCondition(
        `Boolean(document.querySelector('[data-testid="export-artifact-card"]') && document.querySelector('[data-testid="export-playback-video"]'))`,
        45000,
        60
      );

      const sawProgressPanel = await harness.evaluate<boolean>(`(() => {
        try { window.__M7_PROGRESS_OBS__?.disconnect(); } catch {}
        return Boolean(window.__M7_SAW_PROGRESS_PANEL__);
      })()`);

      // Ensure Chrome <video> loads frame data (readyState >= 2) via /api/exports/:jobId
      await harness.evaluate(`(() => {
        const v = document.querySelector('[data-testid="export-playback-video"]');
        if (v) {
          v.muted = true;
          v.preload = 'auto';
          if (v.readyState < 2) {
            v.load();
          }
        }
      })()`);

      await harness.waitForCondition(
        `(() => {
          const v = document.querySelector('[data-testid="export-playback-video"]');
          return Boolean(v && v.readyState >= 2 && v.videoWidth > 0 && Number.isFinite(v.duration) && v.duration > 0);
        })()`,
        15000,
        60
      );

      const videoMetrics = await harness.evaluate<{
        src: string;
        readyState: number;
        videoWidth: number;
        videoHeight: number;
        duration: number;
      }>(`(() => {
        const v = document.querySelector('[data-testid="export-playback-video"]');
        return {
          src: v?.currentSrc || v?.getAttribute('src') || '',
          readyState: v?.readyState ?? 0,
          videoWidth: v?.videoWidth ?? 0,
          videoHeight: v?.videoHeight ?? 0,
          duration: Number.isFinite(v?.duration) ? Number(v.duration.toFixed(3)) : 0
        };
      })()`);

      const jobs = await wsClient.call<any[]>('render.listJobs', {});
      const mp4Job = Array.isArray(jobs)
        ? jobs.find((j) => j.preset === 'mp4_h264' && j.status === 'COMPLETED')
        : null;

      if (!mp4Job?.outputPath || !fs.existsSync(mp4Job.outputPath)) {
        throw new Error('Completed MP4 artifact not found on disk');
      }

      const stat = fs.statSync(mp4Job.outputPath);
      const probe = runFfprobe(mp4Job.outputPath);
      const vStream = probe.streams?.find((s) => s.codec_type === 'video');
      const aStream = probe.streams?.find((s) => s.codec_type === 'audio');
      const probeDuration = Number(probe.format?.duration ?? 0);

      // Verify HTTP Range: bytes=0-1023 -> 206 Partial Content
      const rangeProbe = await httpGetRaw(studio.daemonPort, `/api/exports/${mp4Job.jobId}`, {
        Range: 'bytes=0-1023'
      });

      const f2Pass =
        sawProgressPanel &&
        vStream?.codec_name === 'h264' &&
        aStream?.codec_name === 'aac' &&
        String(aStream?.sample_rate) === '48000' &&
        stat.size > 0 &&
        probeDuration > 0 &&
        videoMetrics.readyState >= 2 &&
        videoMetrics.videoWidth > 0 &&
        videoMetrics.duration > 0 &&
        videoMetrics.src.includes(`/api/exports/${mp4Job.jobId}`) &&
        rangeProbe.statusCode === 206 &&
        rangeProbe.headers['accept-ranges'] === 'bytes' &&
        String(rangeProbe.headers['content-type'] ?? '').includes('video/mp4') &&
        rangeProbe.body.length === 1024;

      flow2 = {
        flowId: 'FLOW-2-MP4-UI-EXPORT-FFPROBE-PLAYBACK',
        name: 'Real MP4 (H.264/AAC) UI Export + ffprobe + HTTP Range 206 + Chrome <video> Playback',
        passed: f2Pass,
        durationMs: +(performance.now() - f2Start).toFixed(2),
        metrics: {
          jobId: mp4Job.jobId,
          sawProgressPanel,
          fileSizeBytes: stat.size,
          videoCodec: vStream?.codec_name ?? null,
          videoPixFmt: vStream?.pix_fmt ?? null,
          audioCodec: aStream?.codec_name ?? null,
          audioSampleRate: aStream?.sample_rate ?? null,
          ffprobeDurationSec: +probeDuration.toFixed(3),
          chromeVideo: videoMetrics,
          rangeStatusCode: rangeProbe.statusCode,
          rangeBytesReceived: rangeProbe.body.length,
          rangeContentType: rangeProbe.headers['content-type'] ?? null
        }
      };

      // Close modal cleanly
      await harness.evaluate(`document.querySelector('[data-testid="preflight-close-btn"]')?.click()`);
    } catch (err: any) {
      flow2 = {
        flowId: 'FLOW-2-MP4-UI-EXPORT-FFPROBE-PLAYBACK',
        name: 'Real MP4 (H.264/AAC) UI Export + ffprobe + HTTP Range 206 + Chrome <video> Playback',
        passed: false,
        durationMs: +(performance.now() - f2Start).toFixed(2),
        metrics: {},
        error: err?.message ?? String(err)
      };
    }
    console.log(
      `[M7-E2E] Flow 2 (MP4 Export + Chrome Playback): ${flow2.passed ? 'PASS' : 'FAIL'} (${flow2.durationMs}ms)`
    );

    // ------------------------------------------------------------------------
    // Flow 3: Real ProRes 422 HQ (.mov) Export + ffprobe
    // ------------------------------------------------------------------------
    const f3Start = performance.now();
    let flow3: M7FlowResult;
    try {
      const startRes = await wsClient.call<any>('render.start', {
        executeRender: true,
        preset: 'prores_422_hq',
        projectId: 'm7_prores_test',
        projectName: 'M7 ProRes Master',
        width: 640,
        height: 360,
        fps: 30,
        totalFrames: 30
      });

      if (!startRes?.ok || !startRes?.jobId) {
        throw new Error(`ProRes start failed: ${JSON.stringify(startRes)}`);
      }

      const finalJob = await waitForJobTerminalStatus(wsClient, startRes.jobId, 45000);
      if (finalJob.status !== 'COMPLETED' || !finalJob.outputPath || !fs.existsSync(finalJob.outputPath)) {
        throw new Error(`ProRes job did not complete cleanly: ${JSON.stringify(finalJob)}`);
      }

      const stat = fs.statSync(finalJob.outputPath);
      const probe = runFfprobe(finalJob.outputPath);
      const vStream = probe.streams?.find((s) => s.codec_type === 'video');
      const aStream = probe.streams?.find((s) => s.codec_type === 'audio');
      const probeDuration = Number(probe.format?.duration ?? 0);

      const f3Pass =
        finalJob.status === 'COMPLETED' &&
        finalJob.outputPath.endsWith('.mov') &&
        stat.size > 0 &&
        probeDuration > 0 &&
        vStream?.codec_name === 'prores' &&
        vStream?.pix_fmt === 'yuv422p10le' &&
        aStream?.codec_name === 'pcm_s24le' &&
        String(aStream?.sample_rate) === '48000';

      flow3 = {
        flowId: 'FLOW-3-PRORES-422-HQ-EXPORT-FFPROBE',
        name: 'Real ProRes 422 HQ (.mov) Export + ffprobe (prores yuv422p10le + pcm_s24le)',
        passed: f3Pass,
        durationMs: +(performance.now() - f3Start).toFixed(2),
        metrics: {
          jobId: startRes.jobId,
          status: finalJob.status,
          outputExt: path.extname(finalJob.outputPath),
          fileSizeBytes: stat.size,
          videoCodec: vStream?.codec_name ?? null,
          videoPixFmt: vStream?.pix_fmt ?? null,
          audioCodec: aStream?.codec_name ?? null,
          audioSampleRate: aStream?.sample_rate ?? null,
          ffprobeDurationSec: +probeDuration.toFixed(3)
        }
      };
    } catch (err: any) {
      flow3 = {
        flowId: 'FLOW-3-PRORES-422-HQ-EXPORT-FFPROBE',
        name: 'Real ProRes 422 HQ (.mov) Export + ffprobe (prores yuv422p10le + pcm_s24le)',
        passed: false,
        durationMs: +(performance.now() - f3Start).toFixed(2),
        metrics: {},
        error: err?.message ?? String(err)
      };
    }
    console.log(
      `[M7-E2E] Flow 3 (ProRes 422 HQ Export): ${flow3.passed ? 'PASS' : 'FAIL'} (${flow3.durationMs}ms)`
    );

    // ------------------------------------------------------------------------
    // Flow 4: Live Mid-Flight Cancellation (900f job -> render.cancel -> CANCELLED + partial deleted)
    // ------------------------------------------------------------------------
    const f4Start = performance.now();
    let flow4: M7FlowResult;
    try {
      const startRes = await wsClient.call<any>('render.start', {
        executeRender: true,
        preset: 'mp4_h264',
        projectId: 'm7_cancel_test',
        projectName: 'M7 Cancel Job',
        width: 1280,
        height: 720,
        fps: 60,
        totalFrames: 900
      });

      if (!startRes?.ok || !startRes?.jobId) {
        throw new Error(`Cancel target start failed: ${JSON.stringify(startRes)}`);
      }

      const outputPath = startRes.job?.outputPath as string;

      // Let FFmpeg enter active encoding briefly before cancelling mid-flight
      await sleep(200);
      const cancelRes = await wsClient.call<any>('render.cancel', { jobId: startRes.jobId });

      // Wait for FFmpeg process close & partial file cleanup
      let finalStatus = await wsClient.call<any>('render.status', { jobId: startRes.jobId });
      for (let i = 0; i < 30; i++) {
        if (!outputPath || !fs.existsSync(outputPath)) break;
        await sleep(100);
      }
      finalStatus = await wsClient.call<any>('render.status', { jobId: startRes.jobId });
      const partialExists = Boolean(outputPath && fs.existsSync(outputPath));

      const f4Pass =
        cancelRes?.ok === true &&
        cancelRes?.status === 'CANCELLED' &&
        finalStatus?.status === 'CANCELLED' &&
        !partialExists;

      flow4 = {
        flowId: 'FLOW-4-LIVE-MIDFLIGHT-CANCELLATION',
        name: 'Live Mid-Flight Cancellation (900f Job -> CANCELLED & Partial Output Deleted)',
        passed: f4Pass,
        durationMs: +(performance.now() - f4Start).toFixed(2),
        metrics: {
          jobId: startRes.jobId,
          cancelOk: cancelRes?.ok,
          cancelStatus: cancelRes?.status,
          finalJobStatus: finalStatus?.status,
          partialOutputExists: partialExists
        }
      };
    } catch (err: any) {
      flow4 = {
        flowId: 'FLOW-4-LIVE-MIDFLIGHT-CANCELLATION',
        name: 'Live Mid-Flight Cancellation (900f Job -> CANCELLED & Partial Output Deleted)',
        passed: false,
        durationMs: +(performance.now() - f4Start).toFixed(2),
        metrics: {},
        error: err?.message ?? String(err)
      };
    }
    console.log(
      `[M7-E2E] Flow 4 (Mid-Flight Cancel): ${flow4.passed ? 'PASS' : 'FAIL'} (${flow4.durationMs}ms)`
    );

    // ------------------------------------------------------------------------
    // Flow 5: Artifact Security Negative Control (Traversal -> 400, Nonexistent -> 404)
    // ------------------------------------------------------------------------
    const f5Start = performance.now();
    let flow5: M7FlowResult;
    try {
      const traversalRes = await httpGetRaw(studio.daemonPort, '/api/exports/..%2F..%2Fpackage.json');
      const missingRes = await httpGetRaw(studio.daemonPort, '/api/exports/nonexistent_id');

      const f5Pass =
        (traversalRes.statusCode === 400 || traversalRes.statusCode === 404) &&
        traversalRes.statusCode === 400 &&
        missingRes.statusCode === 404;

      flow5 = {
        flowId: 'FLOW-5-ARTIFACT-SECURITY-NEGATIVE-CONTROL',
        name: 'Artifact Security Negative Control (Path Traversal -> 400, Missing ID -> 404)',
        passed: f5Pass,
        durationMs: +(performance.now() - f5Start).toFixed(2),
        metrics: {
          traversalStatusCode: traversalRes.statusCode,
          missingStatusCode: missingRes.statusCode
        }
      };
    } catch (err: any) {
      flow5 = {
        flowId: 'FLOW-5-ARTIFACT-SECURITY-NEGATIVE-CONTROL',
        name: 'Artifact Security Negative Control (Path Traversal -> 400, Missing ID -> 404)',
        passed: false,
        durationMs: +(performance.now() - f5Start).toFixed(2),
        metrics: {},
        error: err?.message ?? String(err)
      };
    }
    console.log(
      `[M7-E2E] Flow 5 (Security Negative Control): ${flow5.passed ? 'PASS' : 'FAIL'} (${flow5.durationMs}ms)`
    );

    const allFlows = [flow1, flow2, flow3, flow4, flow5];
    const passedFlows = allFlows.filter((f) => f.passed).length;
    const allPassed =
      passedFlows === allFlows.length &&
      uncaughtPageErrors.length === 0 &&
      consoleErrors.length === 0;

    let failureReason: string | undefined;
    if (!allPassed) {
      const failedNames = allFlows
        .filter((f) => !f.passed)
        .map((f) => `${f.flowId}${f.error ? `(${f.error})` : ''}`);
      if (uncaughtPageErrors.length > 0) failedNames.push(`uncaughtErrors=${uncaughtPageErrors.length}`);
      if (consoleErrors.length > 0) failedNames.push(`consoleErrors=${consoleErrors.length}`);
      failureReason = failedNames.join('; ');
    }

    return {
      suiteId: 'M7-PRODUCTION-RENDER-EXPORT-E2E',
      standard:
        'ISO/IEC/IEEE 29148:2018 (M7 Real Headless Chrome CDP + Real FFmpeg/FFprobe + Daemon WS/HTTP)',
      evaluatedAt: new Date().toISOString(),
      daemonPort: studio.daemonPort,
      viewportUrl: studio.viewportUrl,
      uncaughtPageErrors,
      consoleErrors,
      flows: {
        flow1_hb18PreflightHardBlock: flow1,
        flow2_mp4UiExportFfprobeAndChromePlayback: flow2,
        flow3_prores422HqExportAndFfprobe: flow3,
        flow4_liveMidFlightCancellation: flow4,
        flow5_artifactSecurityNegativeControl: flow5
      },
      passedFlows,
      totalFlows: allFlows.length,
      verdict: allPassed ? 'PASSED' : 'FAILED',
      failureReason
    };
  } finally {
    wsClient?.close();
    if (harness) {
      await harness.closeAsync();
    }
    if (studio) {
      await studio.stop();
    }
    if (prevExportRoot === undefined) {
      delete process.env.VAC_EXPORT_ROOT;
    } else {
      process.env.VAC_EXPORT_ROOT = prevExportRoot;
    }
    if (tempExportDir) {
      tempExportDir.cleanup();
    }
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  runM7RenderE2ESuite()
    .then((summary) => {
      console.log(JSON.stringify(summary, null, 2));
      process.exit(summary.verdict === 'PASSED' ? 0 : 1);
    })
    .catch((err) => {
      console.error('[M7-E2E-FATAL]', err);
      process.exit(1);
    });
}
