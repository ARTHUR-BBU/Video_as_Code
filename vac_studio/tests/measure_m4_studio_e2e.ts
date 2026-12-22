/**
 * Video-as-Code Studio - M4 Studio E2E Integration Verification Suite
 * Standard: ISO/IEC/IEEE 29148:2018 | Real Headless Chrome (CDP) + Live WS Daemon
 *
 * Verifies all 6 M4 E2E flows with zero mocked browser assertions:
 *  - Flow 1 (TC-HUD-01/02): Live AntiSlopHudPanel HB17 overshoot -> lock -> fix -> unlock -> HB12 sparse warning
 *  - Flow 2 (TC-EARSHOT-01): Live EarshotBankPanel (-14.0 LUFS, -33 ms, -9.0 dB, HB19 CLEAR, Audition clickable)
 *  - Flow 3 (TC-HUD-03): Daemon WS `render.start` pre-flight gate (30f dead-hold blocked vs clean ready)
 *  - Flow 4 (TC-AST-01/03): FS watcher (`project.watchFile` -> `project.fileChanged` <= 300ms) + Opaque Lock toast
 *  - Flow 5 (WBS-1.4): `motion2code` VectorHost iframe mount & frame-accurate seek (`data-current-frame`)
 *  - Flow 6 (TC-DIFF-01): SplitDiffView toggle & metrics badge render
 */

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { WebSocket } from 'ws';
import { launchStudio, type StudioInstance } from '../server/studio_launcher.js';
import { ChromeCdpHarness } from './chrome_cdp_harness.js';
import { createVacTempDir, type VacTempDirHandle } from '../src/utils/vacTemp.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

export interface M4FlowResult {
  flowId: string;
  name: string;
  passed: boolean;
  durationMs: number;
  metrics: Record<string, unknown>;
  error?: string;
}

export interface M4StudioE2ESummary {
  suiteId: 'M4-STUDIO-E2E-INTEGRATION';
  standard: 'ISO/IEC/IEEE 29148:2018 (M4 Real Headless Chrome + Daemon WS)';
  evaluatedAt: string;
  daemonPort: number;
  viewportUrl: string;
  uncaughtPageErrors: string[];
  consoleErrors: string[];
  flows: {
    flow1_liveHud: M4FlowResult;
    flow2_liveEarshotBank: M4FlowResult;
    flow3_preflightExportGateRpc: M4FlowResult;
    flow4_opaqueLockAndFsWatcher: M4FlowResult;
    flow5_vectorHost: M4FlowResult;
    flow6_splitDiffView: M4FlowResult;
  };
  passedFlows: number;
  totalFlows: number;
  verdict: 'PASSED' | 'FAILED';
  failureReason?: string;
}

interface JsonRpcResponse {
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
  private notificationListeners = new Set<(msg: JsonRpcResponse) => void>();

  private constructor(ws: WebSocket) {
    this.ws = ws;
    this.ws.on('message', (raw) => {
      try {
        const msg = JSON.parse(raw.toString()) as JsonRpcResponse;
        if (typeof msg.id === 'number' && this.pending.has(msg.id)) {
          const entry = this.pending.get(msg.id)!;
          clearTimeout(entry.timer);
          this.pending.delete(msg.id);
          if (msg.error) {
            entry.reject(new Error(`RPC Error [${msg.error.code}]: ${msg.error.message}`));
          } else {
            entry.resolve(msg.result);
          }
          return;
        }
        if (typeof msg.method === 'string') {
          for (const listener of this.notificationListeners) {
            listener(msg);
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

  call<T = any>(method: string, params: Record<string, unknown> = {}, timeoutMs = 8000): Promise<T> {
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

  onNotification(listener: (msg: JsonRpcResponse) => void): () => void {
    this.notificationListeners.add(listener);
    return () => {
      this.notificationListeners.delete(listener);
    };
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

function buildSolidRgbaBase64(width: number, height: number, r: number, g: number, b: number): string {
  const buf = Buffer.allocUnsafe(width * height * 4);
  for (let i = 0; i < buf.length; i += 4) {
    buf[i] = r;
    buf[i + 1] = g;
    buf[i + 2] = b;
    buf[i + 3] = 255;
  }
  return buf.toString('base64');
}

function buildMovingRgbaBase64(width: number, height: number, frameIndex: number): string {
  const buf = Buffer.allocUnsafe(width * height * 4);
  for (let i = 0; i < buf.length; i += 4) {
    buf[i] = 10;
    buf[i + 1] = 12;
    buf[i + 2] = 16;
    buf[i + 3] = 255;
  }
  const barX = (frameIndex * 3) % Math.max(4, width - 8);
  for (let y = 4; y < height - 4; y++) {
    for (let x = barX; x < Math.min(width, barX + 8); x++) {
      const o = (y * width + x) * 4;
      buf[o] = 220;
      buf[o + 1] = 180;
      buf[o + 2] = 60;
      buf[o + 3] = 255;
    }
  }
  return buf.toString('base64');
}

export async function runM4StudioE2ESuite(): Promise<M4StudioE2ESummary> {
  console.log('\n' + '='.repeat(84));
  console.log('M4 STUDIO E2E INTEGRATION VERIFICATION SUITE (REAL HEADLESS CHROME + DAEMON WS)');
  console.log('='.repeat(84));

  let studio: StudioInstance | null = null;
  let harness: ChromeCdpHarness | null = null;
  let wsClient: DaemonWsClient | null = null;
  let watcherTempDir: VacTempDirHandle | null = null;

  const uncaughtPageErrors: string[] = [];
  const consoleErrors: string[] = [];

  try {
    studio = await launchStudio({
      viewportPort: 8854,
      daemonStartPort: 9720,
      daemonEndPort: 9740
    });
    console.log(`[M4-E2E] Studio live: viewport=${studio.viewportUrl}, daemonPort=${studio.daemonPort}`);

    harness = new ChromeCdpHarness(9228);
    await harness.connect(15000);

    // Capture all uncaught browser exceptions and console.error calls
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
        // Ignore
      }
    });

    await harness.navigate(studio.viewportUrl);
    await harness.waitForCondition(
      `Boolean(window.__VAC_STUDIO_READY__ && window.__VAC_TELEMETRY__ && document.querySelector('[data-testid="anti-slop-hud-panel"]'))`,
      15000,
      50
    );
    // Wait for SPA daemon WS connection to establish
    await harness.waitForCondition(
      `Boolean(window.__VAC_DISCOVERY_DONE__ && document.body.innerText.includes('Port ${studio.daemonPort} Connected'))`,
      12000,
      50
    );

    wsClient = await DaemonWsClient.connect(`ws://127.0.0.1:${studio.daemonPort}/rpc`);

    // ------------------------------------------------------------------------
    // Flow 1 (TC-HUD-01/02): Live Anti-Slop HUD
    // ------------------------------------------------------------------------
    const f1Start = performance.now();
    let flow1: M4FlowResult;
    try {
      await harness.evaluate(`window.__VAC_TELEMETRY__.injectTestScenario('hb17-overshoot')`);
      await harness.waitForCondition(
        `document.querySelector('[data-testid="hud-hb17-status"]')?.getAttribute('data-severity') === 'BLOCKER'`,
        5000,
        30
      );

      const hb17BlockedState = await harness.evaluate<{
        hb17Severity: string | null;
        hb17Color: string | null;
        renderLockedAttr: string | null;
        renderDisabled: boolean;
        fixBtnExists: boolean;
      }>(`(() => {
        const hb17El = document.querySelector('[data-testid="hud-hb17-status"]');
        const renderBtn = document.querySelector('[data-testid="vac-render-btn"]');
        const fixBtn = document.querySelector('[data-testid="hud-damping-fix-btn"]');
        return {
          hb17Severity: hb17El?.getAttribute('data-severity') ?? null,
          hb17Color: hb17El?.getAttribute('data-indicator-color') ?? null,
          renderLockedAttr: renderBtn?.getAttribute('data-export-locked') ?? null,
          renderDisabled: Boolean(renderBtn && renderBtn.disabled),
          fixBtnExists: Boolean(fixBtn)
        };
      })()`);

      await harness.evaluate(`document.querySelector('[data-testid="hud-damping-fix-btn"]')?.click()`);
      await harness.waitForCondition(
        `document.querySelector('[data-testid="hud-hb17-status"]')?.getAttribute('data-severity') === 'PASS' && document.querySelector('[data-testid="vac-render-btn"]')?.getAttribute('data-export-locked') === 'false'`,
        5000,
        30
      );

      const hb17ClearedState = await harness.evaluate<{
        hb17Severity: string | null;
        renderLockedAttr: string | null;
        renderDisabled: boolean;
      }>(`(() => {
        const hb17El = document.querySelector('[data-testid="hud-hb17-status"]');
        const renderBtn = document.querySelector('[data-testid="vac-render-btn"]');
        return {
          hb17Severity: hb17El?.getAttribute('data-severity') ?? null,
          renderLockedAttr: renderBtn?.getAttribute('data-export-locked') ?? null,
          renderDisabled: Boolean(renderBtn && renderBtn.disabled)
        };
      })()`);

      await harness.evaluate(`window.__VAC_TELEMETRY__.injectTestScenario('hb12-sparse')`);
      await harness.waitForCondition(
        `document.querySelector('[data-testid="hud-hb12-status"]')?.getAttribute('data-severity') === 'WARNING' && Boolean(document.querySelector('[data-testid="vac-hb12-warning"]'))`,
        5000,
        30
      );

      const hb12SparseState = await harness.evaluate<{
        hb12Severity: string | null;
        hb12Color: string | null;
        timelineWarningVisible: boolean;
        timelineWarningText: string;
      }>(`(() => {
        const hb12El = document.querySelector('[data-testid="hud-hb12-status"]');
        const warnEl = document.querySelector('[data-testid="vac-hb12-warning"]');
        const rect = warnEl?.getBoundingClientRect();
        return {
          hb12Severity: hb12El?.getAttribute('data-severity') ?? null,
          hb12Color: hb12El?.getAttribute('data-indicator-color') ?? null,
          timelineWarningVisible: Boolean(warnEl && rect && rect.width > 0 && rect.height > 0),
          timelineWarningText: warnEl?.textContent?.trim() ?? ''
        };
      })()`);

      await harness.evaluate(`window.__VAC_TELEMETRY__.injectTestScenario('reset')`);

      const f1Pass =
        hb17BlockedState.hb17Severity === 'BLOCKER' &&
        hb17BlockedState.hb17Color === 'RED' &&
        hb17BlockedState.renderLockedAttr === 'true' &&
        hb17BlockedState.renderDisabled === true &&
        hb17BlockedState.fixBtnExists === true &&
        hb17ClearedState.hb17Severity === 'PASS' &&
        hb17ClearedState.renderLockedAttr === 'false' &&
        hb17ClearedState.renderDisabled === false &&
        hb12SparseState.hb12Severity === 'WARNING' &&
        hb12SparseState.hb12Color === 'YELLOW' &&
        hb12SparseState.timelineWarningVisible === true;

      flow1 = {
        flowId: 'FLOW-1-TC-HUD-01-02',
        name: 'Live Anti-Slop HUD (HB17 Overshoot Lock/Fix + HB12 Sparse Warning)',
        passed: f1Pass,
        durationMs: +(performance.now() - f1Start).toFixed(2),
        metrics: { hb17BlockedState, hb17ClearedState, hb12SparseState }
      };
    } catch (err: any) {
      flow1 = {
        flowId: 'FLOW-1-TC-HUD-01-02',
        name: 'Live Anti-Slop HUD (HB17 Overshoot Lock/Fix + HB12 Sparse Warning)',
        passed: false,
        durationMs: +(performance.now() - f1Start).toFixed(2),
        metrics: {},
        error: err?.message ?? String(err)
      };
    }
    console.log(`[M4-E2E] Flow 1 (Live HUD): ${flow1.passed ? 'PASSED' : 'FAILED'} (${flow1.durationMs}ms)`);

    // ------------------------------------------------------------------------
    // Flow 2 (TC-EARSHOT-01): Live Earshot Bank
    // ------------------------------------------------------------------------
    const f2Start = performance.now();
    let flow2: M4FlowResult;
    try {
      await harness.evaluate(`(() => {
        const btns = Array.from(document.querySelectorAll('aside button'));
        const earshotTab = btns.find((b) => b.textContent && b.textContent.trim() === 'Earshot');
        if (!earshotTab) throw new Error('EARSHOT_TAB_NOT_FOUND');
        earshotTab.click();
      })()`);

      await harness.waitForCondition(
        `Boolean(document.querySelector('[data-testid="earshot-bank-panel"]'))`,
        5000,
        30
      );

      const earshotState = await harness.evaluate<{
        lufsText: string;
        jCutText: string;
        notchText: string;
        hb19Text: string;
        hb19Violated: string | null;
        auditionBtnExists: boolean;
      }>(`(() => {
        const lufsEl = document.querySelector('[data-testid="earshot-lufs-value"]');
        const jCutEl = document.querySelector('[data-testid="earshot-jcut-value"]');
        const notchEl = document.querySelector('[data-testid="earshot-notch-value"]');
        const hb19El = document.querySelector('[data-testid="earshot-hb19-status"]');
        const auditionBtn = document.querySelector('[data-testid="earshot-audition-btn"]');
        return {
          lufsText: lufsEl?.textContent?.trim() ?? '',
          jCutText: jCutEl?.textContent?.trim() ?? '',
          notchText: notchEl?.textContent?.trim() ?? '',
          hb19Text: hb19El?.textContent?.trim() ?? '',
          hb19Violated: hb19El?.getAttribute('data-violated') ?? null,
          auditionBtnExists: Boolean(auditionBtn)
        };
      })()`);

      // Click Audition Mix button and verify no error occurs, then stop playback
      await harness.evaluate(`document.querySelector('[data-testid="earshot-audition-btn"]')?.click()`);
      await new Promise((r) => setTimeout(r, 120));
      const postClickText = await harness.evaluate<string>(
        `document.querySelector('[data-testid="earshot-audition-btn"]')?.textContent?.trim() ?? ''`
      );
      await harness.evaluate(`document.querySelector('[data-testid="earshot-audition-btn"]')?.click()`);

      const f2Pass =
        earshotState.lufsText.includes('-14.0 LUFS') &&
        earshotState.jCutText.includes('-33 ms') &&
        earshotState.notchText.includes('-9.0 dB') &&
        earshotState.hb19Violated === 'false' &&
        earshotState.hb19Text.includes('HB19') &&
        earshotState.hb19Text.includes('CLEAR') &&
        earshotState.auditionBtnExists === true;

      flow2 = {
        flowId: 'FLOW-2-TC-EARSHOT-01',
        name: 'Live Earshot Bank (BS.1770 -14.0 LUFS, -33 ms, -9.0 dB, HB19 CLEAR, Audition)',
        passed: f2Pass,
        durationMs: +(performance.now() - f2Start).toFixed(2),
        metrics: { ...earshotState, postClickText }
      };
    } catch (err: any) {
      flow2 = {
        flowId: 'FLOW-2-TC-EARSHOT-01',
        name: 'Live Earshot Bank (BS.1770 -14.0 LUFS, -33 ms, -9.0 dB, HB19 CLEAR, Audition)',
        passed: false,
        durationMs: +(performance.now() - f2Start).toFixed(2),
        metrics: {},
        error: err?.message ?? String(err)
      };
    }
    console.log(`[M4-E2E] Flow 2 (Earshot Bank): ${flow2.passed ? 'PASSED' : 'FAILED'} (${flow2.durationMs}ms)`);

    // ------------------------------------------------------------------------
    // Flow 3 (TC-HUD-03): Pre-Flight Export Gate RPC over Real WS
    // ------------------------------------------------------------------------
    const f3Start = performance.now();
    let flow3: M4FlowResult;
    try {
      const w = 32;
      const h = 18;
      const frozenB64 = buildSolidRgbaBase64(w, h, 24, 32, 48);
      const deadHoldFrames = Array.from({ length: 30 }, (_, idx) => ({
        frameIndex: idx,
        rgba: frozenB64
      }));

      const blockedRes = await wsClient.call<any>('render.start', {
        evaluatedAtFrame: 29,
        fps: 60,
        hb18: {
          width: w,
          height: h,
          frames: deadHoldFrames,
          options: { maxAllowedStaticFrames: 30 }
        }
      });

      const movingFrames = Array.from({ length: 12 }, (_, idx) => ({
        frameIndex: idx,
        rgba: buildMovingRgbaBase64(w, h, idx)
      }));

      const cleanRes = await wsClient.call<any>('render.start', {
        evaluatedAtFrame: 11,
        fps: 60,
        hb17: {
          layerId: 'hero-title-text',
          layerType: 'text',
          targetPx: 320,
          springSimulation: {
            fromPx: 0,
            toPx: 320,
            fps: 60,
            durationFrames: 120,
            spring: { damping: 28, stiffness: 180, mass: 1 }
          }
        },
        hb18: {
          width: w,
          height: h,
          frames: movingFrames,
          options: { maxAllowedStaticFrames: 30 }
        }
      });

      const f3Pass =
        blockedRes?.blocked === true &&
        blockedRes?.exitCode === 'EXIT_CODE_HB18_LIVING_HOLD_VIOLATION' &&
        cleanRes?.ok === true &&
        cleanRes?.blocked === false &&
        cleanRes?.status === 'READY_FOR_RENDER';

      flow3 = {
        flowId: 'FLOW-3-TC-HUD-03',
        name: 'Pre-Flight Export Gate RPC (30f Dead-Hold Blocked vs Clean Ready)',
        passed: f3Pass,
        durationMs: +(performance.now() - f3Start).toFixed(2),
        metrics: {
          blocked: blockedRes?.blocked,
          blockedExitCode: blockedRes?.exitCode,
          blockedNumericExitCode: blockedRes?.numericExitCode,
          cleanOk: cleanRes?.ok,
          cleanStatus: cleanRes?.status,
          cleanJobId: cleanRes?.jobId
        }
      };
    } catch (err: any) {
      flow3 = {
        flowId: 'FLOW-3-TC-HUD-03',
        name: 'Pre-Flight Export Gate RPC (30f Dead-Hold Blocked vs Clean Ready)',
        passed: false,
        durationMs: +(performance.now() - f3Start).toFixed(2),
        metrics: {},
        error: err?.message ?? String(err)
      };
    }
    console.log(`[M4-E2E] Flow 3 (Pre-Flight RPC): ${flow3.passed ? 'PASSED' : 'FAILED'} (${flow3.durationMs}ms)`);

    // ------------------------------------------------------------------------
    // Flow 4 (TC-AST-01/03): FS Watcher <= 300ms + Opaque Lock Badge & Toast
    // ------------------------------------------------------------------------
    const f4Start = performance.now();
    let flow4: M4FlowResult;
    try {
      watcherTempDir = createVacTempDir('audit', { label: 'm4-e2e-watcher' });
      const fixtureSrc = path.resolve(__dirname, 'fixtures', 'ast_sample_act1.tsx');
      const tempTsxPath = path.join(watcherTempDir.dir, 'watched_act1.tsx');
      const initialContent = fs.readFileSync(fixtureSrc, 'utf-8');
      fs.writeFileSync(tempTsxPath, initialContent, 'utf-8');

      const watchRes = await wsClient.call<any>('project.watchFile', {
        targetPath: tempTsxPath,
        debounceMs: 30
      });

      // Set up notification promise BEFORE mutating file on disk
      let resolveFileChanged!: (ev: { latencyMs: number; params: any }) => void;
      let rejectFileChanged!: (err: Error) => void;
      const fileChangedPromise = new Promise<{ latencyMs: number; params: any }>((resolve, reject) => {
        resolveFileChanged = resolve;
        rejectFileChanged = reject;
      });

      let mutationDispatchMs = 0;
      const unsubNotify = wsClient.onNotification((msg) => {
        if (msg.method === 'project.fileChanged' && mutationDispatchMs > 0) {
          const latencyMs = +(performance.now() - mutationDispatchMs).toFixed(2);
          resolveFileChanged({ latencyMs, params: msg.params });
        }
      });

      const watchTimeout = setTimeout(() => {
        rejectFileChanged(new Error('FS_WATCHER_NOTIFICATION_TIMEOUT'));
      }, 3000);

      // Brief settle so fs.watch kernel subscription is active
      await new Promise((r) => setTimeout(r, 80));

      const mutatedContent = initialContent.replace('durationInFrames={270}', 'durationInFrames={315}');
      mutationDispatchMs = performance.now();
      fs.writeFileSync(tempTsxPath, mutatedContent, 'utf-8');

      const changeEvent = await fileChangedPromise;
      clearTimeout(watchTimeout);
      unsubNotify();

      // Wait for RigidTimeline in browser to render the opaque badge from project.fileChanged
      await harness.waitForCondition(
        `Boolean(document.querySelector('[data-testid="vac-rigid-timeline"] [data-opaque="true"]'))`,
        5000,
        30
      );

      // Dispatch pointerdown on the opaque resize handle to trigger blocked opaque edit toast
      const opaqueUiState = await harness.evaluate<{
        opaqueBadgeCount: number;
        handleFound: boolean;
      }>(`(() => {
        const badges = document.querySelectorAll('[data-testid="vac-rigid-timeline"] [data-opaque="true"]');
        const handle = document.querySelector('[data-testid^="scene-resize-handle-"][data-opaque="true"]');
        if (handle) {
          handle.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, cancelable: true, clientX: 100, clientY: 100 }));
        }
        return {
          opaqueBadgeCount: badges.length,
          handleFound: Boolean(handle)
        };
      })()`);

      await harness.waitForCondition(
        `Boolean(document.querySelector('[data-testid="vac-opaque-toast"]'))`,
        5000,
        30
      );

      const toastText = await harness.evaluate<string>(
        `document.querySelector('[data-testid="vac-opaque-toast"]')?.textContent?.trim() ?? ''`
      );

      const scenesInEvent = Array.isArray(changeEvent.params?.motionIR?.tracks?.scenes)
        ? changeEvent.params.motionIR.tracks.scenes
        : [];
      const hasOpaqueScene = scenesInEvent.some((s: any) => s.ownership === 'OPAQUE_USER_CODE' || s.isReadOnly === true);
      const hasMutatedDuration = scenesInEvent.some((s: any) => s.durationFrames === 315);

      const f4Pass =
        watchRes?.status === 'WATCHING' &&
        changeEvent.params?.error === null &&
        changeEvent.latencyMs <= 300 &&
        hasOpaqueScene &&
        hasMutatedDuration &&
        opaqueUiState.opaqueBadgeCount > 0 &&
        opaqueUiState.handleFound === true &&
        toastText.includes('OPAQUE_USER_CODE');

      flow4 = {
        flowId: 'FLOW-4-TC-AST-01-03',
        name: 'Opaque Lock Badge/Toast + FS Watcher Notification <= 300ms',
        passed: f4Pass,
        durationMs: +(performance.now() - f4Start).toFixed(2),
        metrics: {
          watchStatus: watchRes?.status,
          fsWatcherLatencyMs: changeEvent.latencyMs,
          budgetMs: 300,
          hasOpaqueScene,
          hasMutatedDuration,
          opaqueBadgeCount: opaqueUiState.opaqueBadgeCount,
          toastText
        }
      };
    } catch (err: any) {
      flow4 = {
        flowId: 'FLOW-4-TC-AST-01-03',
        name: 'Opaque Lock Badge/Toast + FS Watcher Notification <= 300ms',
        passed: false,
        durationMs: +(performance.now() - f4Start).toFixed(2),
        metrics: {},
        error: err?.message ?? String(err)
      };
    }
    console.log(`[M4-E2E] Flow 4 (Opaque + Watcher): ${flow4.passed ? 'PASSED' : 'FAILED'} (${flow4.durationMs}ms)`);

    // ------------------------------------------------------------------------
    // Flow 5 (WBS-1.4): VectorHost (motion2code)
    // ------------------------------------------------------------------------
    const f5Start = performance.now();
    let flow5: M4FlowResult;
    try {
      await harness.evaluate(`(() => {
        const btns = Array.from(document.querySelectorAll('header button'));
        const vecBtn = btns.find((b) => b.textContent && b.textContent.includes('motion2code'));
        if (!vecBtn) throw new Error('MOTION2CODE_ENGINE_BTN_NOT_FOUND');
        vecBtn.click();
      })()`);

      await harness.waitForCondition(
        `Boolean(document.querySelector('[data-testid="vector-host-iframe"]') && window.__VAC_VECTOR_READY__)`,
        8000,
        40
      );

      await harness.evaluate(`window.__VAC_SEEK__(240)`);
      await harness.waitForCondition(
        `document.querySelector('[data-testid="vector-host-iframe"]')?.getAttribute('data-current-frame') === '240'`,
        5000,
        30
      );
      const frame240Check = await harness.evaluate<{ iframeAttr: string | null; innerDocAttr: string | null }>(`(() => {
        const iframe = document.querySelector('[data-testid="vector-host-iframe"]');
        return {
          iframeAttr: iframe?.getAttribute('data-current-frame') ?? null,
          innerDocAttr: iframe?.contentDocument?.documentElement?.getAttribute('data-current-frame') ?? null
        };
      })()`);

      await harness.evaluate(`window.__VAC_SEEK__(480)`);
      await harness.waitForCondition(
        `document.querySelector('[data-testid="vector-host-iframe"]')?.getAttribute('data-current-frame') === '480'`,
        5000,
        30
      );
      const frame480Check = await harness.evaluate<{ iframeAttr: string | null; innerDocAttr: string | null }>(`(() => {
        const iframe = document.querySelector('[data-testid="vector-host-iframe"]');
        return {
          iframeAttr: iframe?.getAttribute('data-current-frame') ?? null,
          innerDocAttr: iframe?.contentDocument?.documentElement?.getAttribute('data-current-frame') ?? null
        };
      })()`);

      const f5Pass =
        frame240Check.iframeAttr === '240' &&
        frame240Check.innerDocAttr === '240' &&
        frame480Check.iframeAttr === '480' &&
        frame480Check.innerDocAttr === '480';

      flow5 = {
        flowId: 'FLOW-5-WBS-1.4',
        name: 'VectorHost (motion2code) Mount & Frame-Accurate Seek',
        passed: f5Pass,
        durationMs: +(performance.now() - f5Start).toFixed(2),
        metrics: { frame240Check, frame480Check }
      };
    } catch (err: any) {
      flow5 = {
        flowId: 'FLOW-5-WBS-1.4',
        name: 'VectorHost (motion2code) Mount & Frame-Accurate Seek',
        passed: false,
        durationMs: +(performance.now() - f5Start).toFixed(2),
        metrics: {},
        error: err?.message ?? String(err)
      };
    }
    console.log(`[M4-E2E] Flow 5 (VectorHost): ${flow5.passed ? 'PASSED' : 'FAILED'} (${flow5.durationMs}ms)`);

    // ------------------------------------------------------------------------
    // Flow 6 (TC-DIFF-01): SplitDiffView
    // ------------------------------------------------------------------------
    const f6Start = performance.now();
    let flow6: M4FlowResult;
    try {
      await harness.evaluate(`document.querySelector('[data-testid="vac-split-diff-toggle"]')?.click()`);
      await harness.waitForCondition(
        `Boolean(document.querySelector('[data-testid="split-diff-view"]') && document.querySelector('[data-testid="split-diff-metrics-badge"]'))`,
        5000,
        30
      );

      const splitDiffState = await harness.evaluate<{
        viewVisible: boolean;
        badgeVisible: boolean;
        badgeText: string;
        splitPercent: string | null;
        heatmapEnabled: string | null;
      }>(`(() => {
        const view = document.querySelector('[data-testid="split-diff-view"]');
        const badge = document.querySelector('[data-testid="split-diff-metrics-badge"]');
        const vRect = view?.getBoundingClientRect();
        const bRect = badge?.getBoundingClientRect();
        return {
          viewVisible: Boolean(view && vRect && vRect.width > 0 && vRect.height > 0),
          badgeVisible: Boolean(badge && bRect && bRect.width > 0 && bRect.height > 0),
          badgeText: badge?.textContent?.trim() ?? '',
          splitPercent: view?.getAttribute('data-split-percent') ?? null,
          heatmapEnabled: view?.getAttribute('data-heatmap-enabled') ?? null
        };
      })()`);

      const f6Pass =
        splitDiffState.viewVisible === true &&
        splitDiffState.badgeVisible === true &&
        splitDiffState.badgeText.length > 0;

      flow6 = {
        flowId: 'FLOW-6-TC-DIFF-01',
        name: 'SplitDiffView Toggle & Metrics Badge Render',
        passed: f6Pass,
        durationMs: +(performance.now() - f6Start).toFixed(2),
        metrics: splitDiffState
      };
    } catch (err: any) {
      flow6 = {
        flowId: 'FLOW-6-TC-DIFF-01',
        name: 'SplitDiffView Toggle & Metrics Badge Render',
        passed: false,
        durationMs: +(performance.now() - f6Start).toFixed(2),
        metrics: {},
        error: err?.message ?? String(err)
      };
    }
    console.log(`[M4-E2E] Flow 6 (SplitDiffView): ${flow6.passed ? 'PASSED' : 'FAILED'} (${flow6.durationMs}ms)`);

    const allFlows = [flow1, flow2, flow3, flow4, flow5, flow6];
    const passedFlows = allFlows.filter((f) => f.passed).length;
    const zeroBrowserErrors = uncaughtPageErrors.length === 0 && consoleErrors.length === 0;
    const allPassed = passedFlows === allFlows.length && zeroBrowserErrors;

    const failureReasons: string[] = [];
    for (const f of allFlows) {
      if (!f.passed) failureReasons.push(`${f.flowId}${f.error ? `: ${f.error}` : ''}`);
    }
    if (uncaughtPageErrors.length > 0) {
      failureReasons.push(`uncaughtPageErrors(${uncaughtPageErrors.length})`);
    }
    if (consoleErrors.length > 0) {
      failureReasons.push(`consoleErrors(${consoleErrors.length})`);
    }

    return {
      suiteId: 'M4-STUDIO-E2E-INTEGRATION',
      standard: 'ISO/IEC/IEEE 29148:2018 (M4 Real Headless Chrome + Daemon WS)',
      evaluatedAt: new Date().toISOString(),
      daemonPort: studio.daemonPort,
      viewportUrl: studio.viewportUrl,
      uncaughtPageErrors,
      consoleErrors,
      flows: {
        flow1_liveHud: flow1,
        flow2_liveEarshotBank: flow2,
        flow3_preflightExportGateRpc: flow3,
        flow4_opaqueLockAndFsWatcher: flow4,
        flow5_vectorHost: flow5,
        flow6_splitDiffView: flow6
      },
      passedFlows,
      totalFlows: allFlows.length,
      verdict: allPassed ? 'PASSED' : 'FAILED',
      ...(failureReasons.length > 0 ? { failureReason: failureReasons.join('; ') } : {})
    };
  } finally {
    wsClient?.close();
    if (harness) {
      await harness.closeAsync().catch(() => {});
    }
    if (studio) {
      await studio.stop().catch(() => {});
    }
    if (watcherTempDir) {
      try {
        watcherTempDir.cleanup();
      } catch {
        // Retry once after brief delay if fs.watch handle just released
        await new Promise((r) => setTimeout(r, 150));
        try {
          watcherTempDir.cleanup();
        } catch {
          // Best-effort cleanup; VAC-TEMP-POLICY TTL will reclaim if locked
        }
      }
    }
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  runM4StudioE2ESuite()
    .then((summary) => {
      console.log(`\nM4 STUDIO E2E VERDICT: ${summary.verdict} (${summary.passedFlows}/${summary.totalFlows} flows)`);
      if (summary.uncaughtPageErrors.length > 0) {
        console.error('[M4-E2E] Uncaught page errors:', summary.uncaughtPageErrors);
      }
      if (summary.consoleErrors.length > 0) {
        console.error('[M4-E2E] Console errors:', summary.consoleErrors);
      }
      if (summary.verdict !== 'PASSED') {
        process.exit(1);
      }
    })
    .catch((err) => {
      console.error('[M4-E2E-FATAL]', err);
      process.exit(1);
    });
}
