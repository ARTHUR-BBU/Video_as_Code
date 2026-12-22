/**
 * Video-as-Code Studio - M6 Real Workspace, Bidirectional Code Editor & AI Director E2E Suite
 * Standard: ISO/IEC/IEEE 29148:2018 | Real Headless Chrome (CDP) + Live WS Daemon + Real Disk Workspace
 *
 * Verifies all 6 M6 acceptance flows with zero mocked browser or disk assertions:
 *  - Flow 1: project.list + project.create + project.open -> LiveCodeEditorPanel loads real disk TSX
 *  - Flow 2: Code -> Disk -> Timeline sync (270 -> 210 in live-code-textarea + Save)
 *  - Flow 3: Syntax Error Guard (broken TSX -> code-editor-error displayed, draft preserved, disk uncorrupted)
 *  - Flow 4: AI Director Offline Local AST ("把 Act1 改成 180 帧" mutates disk+timeline; "把 Act4 改成 120 帧" blocked by OPAQUE_USER_CODE)
 *  - Flow 5: AI Director Spring Fix (inject HB17 overshoot -> "修复弹簧超调" -> Apply Patch -> HB17 clears)
 *  - Flow 6: Path Traversal Negative Control (project.open({ projectId: '../escape' }) rejected cleanly)
 *  - Global invariant: 0 console errors, 0 uncaught page errors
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

export interface M6FlowResult {
  flowId: string;
  name: string;
  passed: boolean;
  durationMs: number;
  metrics: Record<string, unknown>;
  error?: string;
}

export interface M6WorkspaceE2ESummary {
  suiteId: 'M6-WORKSPACE-EDITOR-AI-DIRECTOR-E2E';
  standard: 'ISO/IEC/IEEE 29148:2018 (M6 Real Headless Chrome CDP + Real Disk Workspace + Daemon WS)';
  evaluatedAt: string;
  daemonPort: number;
  viewportUrl: string;
  uncaughtPageErrors: string[];
  consoleErrors: string[];
  flows: {
    flow1_workspaceListCreateOpenAndCodeLoad: M6FlowResult;
    flow2_codeToDiskToTimelineSync: M6FlowResult;
    flow3_syntaxErrorGuardPreservesDisk: M6FlowResult;
    flow4_aiDirectorLocalAstAndOpaqueGuard: M6FlowResult;
    flow5_aiDirectorSpringFixClearsHb17: M6FlowResult;
    flow6_pathTraversalNegativeControl: M6FlowResult;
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

  close(): void {
    for (const entry of this.pending.values()) {
      clearTimeout(entry.timer);
      entry.reject(new Error('WS_CLOSED'));
    }
    this.pending.clear();
    try {
      this.ws.close();
    } catch {
      // Ignore
    }
  }
}

function copyDirRecursiveSync(srcDir: string, destDir: string): void {
  fs.mkdirSync(destDir, { recursive: true });
  for (const entry of fs.readdirSync(srcDir, { withFileTypes: true })) {
    const srcPath = path.join(srcDir, entry.name);
    const destPath = path.join(destDir, entry.name);
    if (entry.isDirectory()) {
      copyDirRecursiveSync(srcPath, destPath);
    } else if (entry.isFile()) {
      fs.copyFileSync(srcPath, destPath);
    }
  }
}

async function setReactTextareaValue(
  harness: ChromeCdpHarness,
  selector: string,
  value: string
): Promise<void> {
  const escapedSelector = JSON.stringify(selector);
  const escapedValue = JSON.stringify(value);
  await harness.evaluate(`(() => {
    const el = document.querySelector(${escapedSelector});
    if (!el) throw new Error('TEXTAREA_NOT_FOUND: ' + ${escapedSelector});
    const setter = Object.getOwnPropertyDescriptor(window.HTMLTextAreaElement.prototype, 'value')?.set;
    if (!setter) throw new Error('TEXTAREA_VALUE_SETTER_MISSING');
    setter.call(el, ${escapedValue});
    el.dispatchEvent(new Event('input', { bubbles: true }));
    el.dispatchEvent(new Event('change', { bubbles: true }));
  })()`);
}

async function setReactSelectValue(
  harness: ChromeCdpHarness,
  selector: string,
  value: string
): Promise<void> {
  const escapedSelector = JSON.stringify(selector);
  const escapedValue = JSON.stringify(value);
  await harness.evaluate(`(() => {
    const el = document.querySelector(${escapedSelector});
    if (!el) throw new Error('SELECT_NOT_FOUND: ' + ${escapedSelector});
    const setter = Object.getOwnPropertyDescriptor(window.HTMLSelectElement.prototype, 'value')?.set;
    if (!setter) throw new Error('SELECT_VALUE_SETTER_MISSING');
    setter.call(el, ${escapedValue});
    el.dispatchEvent(new Event('change', { bubbles: true }));
  })()`);
}

export async function runM6WorkspaceE2ESuite(): Promise<M6WorkspaceE2ESummary> {
  console.log('\n' + '='.repeat(84));
  console.log('M6 REAL WORKSPACE, CODE EDITOR & AI DIRECTOR COPILOT E2E SUITE (REAL CHROME CDP)');
  console.log('='.repeat(84));

  let tempWorkspace: VacTempDirHandle | null = null;
  let studio: StudioInstance | null = null;
  let harness: ChromeCdpHarness | null = null;
  let wsClient: DaemonWsClient | null = null;

  const prevWorkspaceRoot = process.env.VAC_WORKSPACE_ROOT;
  const uncaughtPageErrors: string[] = [];
  const consoleErrors: string[] = [];

  try {
    // Allocate isolated workspace under D:\VacTemp\audit\ via vacTemp and seed bronze_heritage fixture
    tempWorkspace = createVacTempDir('audit', { label: 'm6-e2e-workspace' });
    const fixtureBronzeDir = path.resolve(__dirname, '..', 'workspace_projects', 'bronze_heritage');
    const tempBronzeDir = path.join(tempWorkspace.dir, 'bronze_heritage');
    copyDirRecursiveSync(fixtureBronzeDir, tempBronzeDir);
    const bronzeVideoPath = path.join(tempBronzeDir, 'src', 'Video.tsx');

    process.env.VAC_WORKSPACE_ROOT = tempWorkspace.dir;

    studio = await launchStudio({
      viewportPort: 8856,
      daemonStartPort: 9720
    });
    console.log(
      `[M6-E2E] Studio live: viewport=${studio.viewportUrl}, daemonPort=${studio.daemonPort}, workspaceRoot=${tempWorkspace.dir}`
    );

    wsClient = await DaemonWsClient.connect(`ws://127.0.0.1:${studio.daemonPort}/rpc`);

    harness = new ChromeCdpHarness(9230);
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
    // Flow 1: project.list + project.create + project.open -> LiveCodeEditorPanel loads real disk TSX
    // ------------------------------------------------------------------------
    const f1Start = performance.now();
    let flow1: M6FlowResult;
    try {
      await harness.waitForCondition(
        `Array.from(document.querySelectorAll('[data-testid="project-switcher-select"] option')).some((o) => o.value === 'bronze_heritage')`,
        8000,
        40
      );

      // Click "+ New" button to invoke project.create -> project.list -> project.open
      await harness.evaluate(`document.querySelector('[data-testid="project-create-btn"]')?.click()`);
      await harness.waitForCondition(
        `Array.from(document.querySelectorAll('[data-testid="project-switcher-select"] option')).length >= 3`,
        8000,
        40
      );

      const listAfterCreate = await wsClient.call<any>('project.list', {});
      const createdCount = Array.isArray(listAfterCreate?.projects) ? listAfterCreate.projects.length : 0;

      // Switch to bronze_heritage via project-switcher-select -> triggers project.open
      await setReactSelectValue(harness, '[data-testid="project-switcher-select"]', 'bronze_heritage');
      await harness.waitForCondition(
        `Boolean(document.querySelector('[data-testid="scene-block-Act1_HeroTitle"]') && document.querySelector('[data-testid="scene-block-Act4_DynamicGrid"]'))`,
        8000,
        40
      );

      // Open Code tab and verify real disk TSX loaded in LiveCodeEditorPanel
      await harness.evaluate(`document.querySelector('[data-testid="inspector-tab-code"]')?.click()`);
      await harness.waitForCondition(
        `Boolean(document.querySelector('[data-testid="live-code-textarea"]')?.value?.includes('BronzeHeritageVideo'))`,
        8000,
        40
      );

      const editorInfo = await harness.evaluate<{
        selectedProject: string;
        hasHeroTitle: boolean;
        hasDuration270: boolean;
        status: string | null;
      }>(`(() => {
        const sel = document.querySelector('[data-testid="project-switcher-select"]');
        const ta = document.querySelector('[data-testid="live-code-textarea"]');
        const st = document.querySelector('[data-testid="code-editor-status"]');
        return {
          selectedProject: sel?.value ?? '',
          hasHeroTitle: Boolean(ta?.value?.includes('Act1_HeroTitle')),
          hasDuration270: Boolean(ta?.value?.includes('durationInFrames={270}')),
          status: st?.getAttribute('data-status') ?? null
        };
      })()`);

      const f1Pass =
        createdCount >= 2 &&
        editorInfo.selectedProject === 'bronze_heritage' &&
        editorInfo.hasHeroTitle &&
        editorInfo.hasDuration270 &&
        editorInfo.status === 'CLEAN';

      flow1 = {
        flowId: 'FLOW-1-WORKSPACE-LIST-CREATE-OPEN',
        name: 'project.list + project.create + project.open -> LiveCodeEditorPanel Loads Disk TSX',
        passed: f1Pass,
        durationMs: +(performance.now() - f1Start).toFixed(2),
        metrics: { createdCount, ...editorInfo }
      };
    } catch (err: any) {
      flow1 = {
        flowId: 'FLOW-1-WORKSPACE-LIST-CREATE-OPEN',
        name: 'project.list + project.create + project.open -> LiveCodeEditorPanel Loads Disk TSX',
        passed: false,
        durationMs: +(performance.now() - f1Start).toFixed(2),
        metrics: {},
        error: err?.message ?? String(err)
      };
    }
    console.log(`[M6-E2E] Flow 1 (Workspace List/Create/Open): ${flow1.passed ? 'PASSED' : 'FAILED'} (${flow1.durationMs}ms)`);

    // ------------------------------------------------------------------------
    // Flow 2: Code -> Disk -> Timeline sync (durationInFrames={270} -> 210)
    // ------------------------------------------------------------------------
    const f2Start = performance.now();
    let flow2: M6FlowResult;
    try {
      const currentCode = await harness.evaluate<string>(
        `document.querySelector('[data-testid="live-code-textarea"]')?.value ?? ''`
      );
      const editedCode = currentCode.replace('durationInFrames={270}', 'durationInFrames={210}');
      if (editedCode === currentCode) {
        throw new Error('FAILED_TO_LOCATE_DURATION_270_IN_EDITOR');
      }

      await setReactTextareaValue(harness, '[data-testid="live-code-textarea"]', editedCode);
      await harness.waitForCondition(
        `document.querySelector('[data-testid="code-editor-status"]')?.getAttribute('data-status') === 'DIRTY'`,
        4000,
        30
      );

      await harness.evaluate(`document.querySelector('[data-testid="code-editor-save-btn"]')?.click()`);
      await harness.waitForCondition(
        `document.querySelector('[data-testid="code-editor-status"]')?.getAttribute('data-status') === 'CLEAN'`,
        8000,
        40
      );
      await harness.waitForCondition(
        `Boolean(document.querySelector('[data-testid="explorer-scene-Act1_HeroTitle"]')?.textContent?.includes('210'))`,
        5000,
        40
      );

      // Wait 450ms past ProjectFileWatcher 50ms debounce to verify watcher broadcast preserves titles & opaque width
      await new Promise((r) => setTimeout(r, 450));

      const diskAfterSave = fs.readFileSync(bronzeVideoPath, 'utf-8');
      const postWatcherState = await harness.evaluate<{
        explorerAct1Text: string;
        timelineAct1Text: string;
        explorerAct4Text: string;
        act4WidthPx: number;
      }>(`(() => {
        const exp1 = document.querySelector('[data-testid="explorer-scene-Act1_HeroTitle"]');
        const tl1 = document.querySelector('[data-testid="scene-block-Act1_HeroTitle"]');
        const exp4 = document.querySelector('[data-testid="explorer-scene-Act4_DynamicGrid"]');
        const tl4 = document.querySelector('[data-testid="scene-block-Act4_DynamicGrid"]');
        return {
          explorerAct1Text: exp1?.textContent ?? '',
          timelineAct1Text: tl1?.textContent ?? '',
          explorerAct4Text: exp4?.textContent ?? '',
          act4WidthPx: tl4 ? Math.round(tl4.getBoundingClientRect().width) : 0
        };
      })()`);

      const diskUpdated = diskAfterSave.includes('durationInFrames={210}');
      const timelineUpdated = postWatcherState.explorerAct1Text.includes('210');
      const act1TitlesPreserved =
        postWatcherState.explorerAct1Text.includes('Act1_HeroTitle') &&
        postWatcherState.timelineAct1Text.includes('Act1_HeroTitle');
      const act4NotNegative = !postWatcherState.explorerAct4Text.includes('-1');
      const act4VisibleOnTimeline = postWatcherState.act4WidthPx > 20;

      flow2 = {
        flowId: 'FLOW-2-CODE-TO-DISK-TO-TIMELINE',
        name: 'Code -> Disk -> Timeline Sync (270 -> 210) + Post-Watcher Title & Opaque Width Guard',
        passed:
          diskUpdated &&
          timelineUpdated &&
          act1TitlesPreserved &&
          act4NotNegative &&
          act4VisibleOnTimeline,
        durationMs: +(performance.now() - f2Start).toFixed(2),
        metrics: {
          diskUpdated,
          timelineUpdated,
          act1TitlesPreserved,
          act4NotNegative,
          act4VisibleOnTimeline,
          ...postWatcherState
        }
      };
    } catch (err: any) {
      flow2 = {
        flowId: 'FLOW-2-CODE-TO-DISK-TO-TIMELINE',
        name: 'Code -> Disk -> Timeline Sync (270 -> 210)',
        passed: false,
        durationMs: +(performance.now() - f2Start).toFixed(2),
        metrics: {},
        error: err?.message ?? String(err)
      };
    }
    console.log(`[M6-E2E] Flow 2 (Code->Disk->Timeline): ${flow2.passed ? 'PASSED' : 'FAILED'} (${flow2.durationMs}ms)`);

    // ------------------------------------------------------------------------
    // Flow 3: Syntax Error Guard (broken TSX -> error displayed, draft preserved, disk uncorrupted)
    // ------------------------------------------------------------------------
    const f3Start = performance.now();
    let flow3: M6FlowResult;
    try {
      const diskBeforeBroken = fs.readFileSync(bronzeVideoPath, 'utf-8');
      const brokenTsx = `import React from 'react';\nexport const Broken = () => (<Sequence name="Act1_HeroTitle" from={0} durationInFrames={{{{ />;\n`;

      await setReactTextareaValue(harness, '[data-testid="live-code-textarea"]', brokenTsx);
      await harness.waitForCondition(
        `document.querySelector('[data-testid="code-editor-status"]')?.getAttribute('data-status') === 'DIRTY'`,
        4000,
        30
      );

      await harness.evaluate(`document.querySelector('[data-testid="code-editor-save-btn"]')?.click()`);
      await harness.waitForCondition(
        `Boolean(document.querySelector('[data-testid="code-editor-error"]')) && document.querySelector('[data-testid="code-editor-status"]')?.getAttribute('data-status') === 'SYNTAX_ERROR'`,
        8000,
        40
      );

      const errorState = await harness.evaluate<{
        errorBannerText: string;
        draftPreserved: boolean;
        status: string | null;
      }>(`(() => ({
        errorBannerText: document.querySelector('[data-testid="code-editor-error"]')?.textContent?.trim() ?? '',
        draftPreserved: Boolean(document.querySelector('[data-testid="live-code-textarea"]')?.value?.includes('durationInFrames={{{{')),
        status: document.querySelector('[data-testid="code-editor-status"]')?.getAttribute('data-status') ?? null
      }))()`);

      const diskAfterBroken = fs.readFileSync(bronzeVideoPath, 'utf-8');
      const diskUncorrupted = diskAfterBroken === diskBeforeBroken;

      // Revert editor draft cleanly for subsequent flows
      await harness.evaluate(`document.querySelector('[data-testid="code-editor-revert-btn"]')?.click()`);
      await harness.waitForCondition(
        `document.querySelector('[data-testid="code-editor-status"]')?.getAttribute('data-status') === 'CLEAN'`,
        4000,
        30
      );

      const f3Pass =
        errorState.errorBannerText.length > 0 &&
        errorState.draftPreserved &&
        errorState.status === 'SYNTAX_ERROR' &&
        diskUncorrupted;

      flow3 = {
        flowId: 'FLOW-3-SYNTAX-ERROR-GUARD',
        name: 'Syntax Error Guard (Error Banner + Draft Preserved + Disk Uncorrupted)',
        passed: f3Pass,
        durationMs: +(performance.now() - f3Start).toFixed(2),
        metrics: {
          errorBannerLength: errorState.errorBannerText.length,
          draftPreserved: errorState.draftPreserved,
          status: errorState.status,
          diskUncorrupted
        }
      };
    } catch (err: any) {
      flow3 = {
        flowId: 'FLOW-3-SYNTAX-ERROR-GUARD',
        name: 'Syntax Error Guard (Error Banner + Draft Preserved + Disk Uncorrupted)',
        passed: false,
        durationMs: +(performance.now() - f3Start).toFixed(2),
        metrics: {},
        error: err?.message ?? String(err)
      };
    }
    console.log(`[M6-E2E] Flow 3 (Syntax Error Guard): ${flow3.passed ? 'PASSED' : 'FAILED'} (${flow3.durationMs}ms)`);

    // ------------------------------------------------------------------------
    // Flow 4: AI Director Offline Local AST (Act1 -> 180f + Act4 OPAQUE blocked with 0 disk mutation)
    // ------------------------------------------------------------------------
    const f4Start = performance.now();
    let flow4: M6FlowResult;
    try {
      await harness.evaluate(`document.querySelector('[data-testid="inspector-tab-ai"]')?.click()`);
      await harness.waitForCondition(
        `Boolean(document.querySelector('[data-testid="ai-prompt-input"]'))`,
        5000,
        30
      );

      // 4A: Valid MDZ scene mutation via natural language
      await setReactTextareaValue(harness, '[data-testid="ai-prompt-input"]', '把 Act1 改成 180 帧');
      await harness.evaluate(`document.querySelector('[data-testid="ai-send-btn"]')?.click()`);
      await harness.waitForCondition(
        `document.querySelectorAll('[data-testid="ai-apply-patch-btn"]').length >= 1`,
        8000,
        40
      );
      await harness.evaluate(`(() => {
        const btns = document.querySelectorAll('[data-testid="ai-apply-patch-btn"]');
        btns[btns.length - 1]?.click();
      })()`);

      await harness.waitForCondition(
        `Boolean(document.querySelector('[data-testid="explorer-scene-Act1_HeroTitle"]')?.textContent?.includes('180'))`,
        8000,
        40
      );

      const diskAfterAct1Patch = fs.readFileSync(bronzeVideoPath, 'utf-8');
      const act1DiskUpdatedTo180 = diskAfterAct1Patch.includes('durationInFrames={180}');

      // 4B: OPAQUE_USER_CODE scene mutation blocked with 0 disk mutation
      const diskBeforeOpaquePrompt = diskAfterAct1Patch;
      await setReactTextareaValue(harness, '[data-testid="ai-prompt-input"]', '把 Act4 改成 120 帧');
      await harness.evaluate(`document.querySelector('[data-testid="ai-send-btn"]')?.click()`);
      await harness.waitForCondition(
        `Boolean(document.querySelector('[data-testid="ai-opaque-guard-banner"]'))`,
        8000,
        40
      );

      const opaqueBannerText = await harness.evaluate<string>(
        `document.querySelector('[data-testid="ai-opaque-guard-banner"]')?.textContent?.trim() ?? ''`
      );
      const diskAfterOpaquePrompt = fs.readFileSync(bronzeVideoPath, 'utf-8');
      const zeroOpaqueDiskMutation = diskAfterOpaquePrompt === diskBeforeOpaquePrompt;

      // 4C: Built-in Quick-Action chip ai-chip-tighten-act1 emits SCENE_DURATION_PATCH in BOTH zh and en
      const countBeforeZhChip = await harness.evaluate<number>(
        `document.querySelectorAll('[data-testid="ai-apply-patch-btn"]').length`
      );
      await harness.evaluate(`document.querySelector('[data-testid="ai-chip-tighten-act1"]')?.click()`);
      await harness.waitForCondition(
        `document.querySelectorAll('[data-testid="ai-apply-patch-btn"]').length > ${countBeforeZhChip}`,
        8000,
        40
      );
      const countAfterZhChip = await harness.evaluate<number>(
        `document.querySelectorAll('[data-testid="ai-apply-patch-btn"]').length`
      );

      await harness.evaluate(`document.querySelector('[data-testid="lang-btn-en"]')?.click()`);
      await harness.waitForCondition(
        `document.querySelector('[data-testid="vac-studio-shell"]')?.getAttribute('data-locale') === 'en'`,
        4000,
        30
      );
      await harness.evaluate(`document.querySelector('[data-testid="ai-chip-tighten-act1"]')?.click()`);
      await harness.waitForCondition(
        `document.querySelectorAll('[data-testid="ai-apply-patch-btn"]').length > ${countAfterZhChip}`,
        8000,
        40
      );
      const countAfterEnChip = await harness.evaluate<number>(
        `document.querySelectorAll('[data-testid="ai-apply-patch-btn"]').length`
      );
      // Restore ZH locale before Flow 5
      await harness.evaluate(`document.querySelector('[data-testid="lang-btn-zh"]')?.click()`);
      await harness.waitForCondition(
        `document.querySelector('[data-testid="vac-studio-shell"]')?.getAttribute('data-locale') === 'zh'`,
        4000,
        30
      );

      const zhTightenChipPassed = countAfterZhChip > countBeforeZhChip;
      const enTightenChipPassed = countAfterEnChip > countAfterZhChip;

      const f4Pass =
        act1DiskUpdatedTo180 &&
        opaqueBannerText.length > 0 &&
        zeroOpaqueDiskMutation &&
        zhTightenChipPassed &&
        enTightenChipPassed;

      flow4 = {
        flowId: 'FLOW-4-AI-DIRECTOR-LOCAL-AST-AND-OPAQUE-GUARD',
        name: 'AI Director Local AST (Act1->180f + Act4 OPAQUE Blocked + ZH/EN Tighten Chips)',
        passed: f4Pass,
        durationMs: +(performance.now() - f4Start).toFixed(2),
        metrics: {
          act1DiskUpdatedTo180,
          opaqueBannerText: opaqueBannerText.slice(0, 120),
          zeroOpaqueDiskMutation,
          zhTightenChipPassed,
          enTightenChipPassed
        }
      };
    } catch (err: any) {
      flow4 = {
        flowId: 'FLOW-4-AI-DIRECTOR-LOCAL-AST-AND-OPAQUE-GUARD',
        name: 'AI Director Local AST (Act1->180f Disk+Timeline + Act4 OPAQUE Blocked)',
        passed: false,
        durationMs: +(performance.now() - f4Start).toFixed(2),
        metrics: {},
        error: err?.message ?? String(err)
      };
    }
    console.log(`[M6-E2E] Flow 4 (AI Director Local AST + Opaque Guard): ${flow4.passed ? 'PASSED' : 'FAILED'} (${flow4.durationMs}ms)`);

    // ------------------------------------------------------------------------
    // Flow 5: AI Director Spring Fix ("修复弹簧超调" -> Apply Patch -> HB17 clears)
    // ------------------------------------------------------------------------
    const f5Start = performance.now();
    let flow5: M6FlowResult;
    try {
      await harness.evaluate(`window.__VAC_TELEMETRY__.injectTestScenario('hb17-overshoot')`);
      await harness.waitForCondition(
        `document.querySelector('[data-testid="vac-render-btn"]')?.getAttribute('data-export-locked') === 'true'`,
        5000,
        30
      );

      const priorApplyCount = await harness.evaluate<number>(
        `document.querySelectorAll('[data-testid="ai-apply-patch-btn"]').length`
      );

      // Click built-in ZH Quick-Action chip (contains "HB17" -> must compute damping >= 26, NOT 17!)
      await harness.evaluate(`document.querySelector('[data-testid="ai-chip-fix-damping"]')?.click()`);
      await harness.waitForCondition(
        `document.querySelectorAll('[data-testid="ai-apply-patch-btn"]').length > ${priorApplyCount}`,
        8000,
        40
      );

      const dampingValue = await harness.evaluate<number>(`(() => {
        const drawerText = document.querySelector('[data-testid="right-inspector-drawer"]')?.innerText ?? '';
        const matches = Array.from(drawerText.matchAll(/\\+\\s*damping:\\s*(\\d+(?:\\.\\d+)?)/g));
        if (matches.length === 0) return 0;
        return parseFloat(matches[matches.length - 1][1]);
      })()`);

      await harness.evaluate(`(() => {
        const btns = document.querySelectorAll('[data-testid="ai-apply-patch-btn"]');
        btns[btns.length - 1]?.click();
      })()`);

      await harness.waitForCondition(
        `document.querySelector('[data-testid="vac-render-btn"]')?.getAttribute('data-export-locked') === 'false'`,
        6000,
        40
      );

      const postFixSnap = await harness.evaluate<{ exportLocked: boolean }>(`(() => ({
        exportLocked: document.querySelector('[data-testid="vac-render-btn"]')?.getAttribute('data-export-locked') === 'true'
      }))()`);

      flow5 = {
        flowId: 'FLOW-5-AI-DIRECTOR-SPRING-FIX-HB17',
        name: 'AI Director Spring Fix (ZH Chip -> Critical Damping >= 26 -> HB17 Clears)',
        passed: !postFixSnap.exportLocked && dampingValue >= 26,
        durationMs: +(performance.now() - f5Start).toFixed(2),
        metrics: { ...postFixSnap, dampingValue }
      };
    } catch (err: any) {
      flow5 = {
        flowId: 'FLOW-5-AI-DIRECTOR-SPRING-FIX-HB17',
        name: 'AI Director Spring Fix ("修复弹簧超调" -> Apply Patch -> HB17 Clears)',
        passed: false,
        durationMs: +(performance.now() - f5Start).toFixed(2),
        metrics: {},
        error: err?.message ?? String(err)
      };
    }
    console.log(`[M6-E2E] Flow 5 (AI Director Spring Fix): ${flow5.passed ? 'PASSED' : 'FAILED'} (${flow5.durationMs}ms)`);

    // ------------------------------------------------------------------------
    // Flow 6: Path Traversal Negative Control (project.open({ projectId: '../escape' }) rejected)
    // ------------------------------------------------------------------------
    const f6Start = performance.now();
    let flow6: M6FlowResult;
    try {
      let unixEscapeRejected = false;
      let unixErrorMsg = '';
      try {
        await wsClient.call('project.open', { projectId: '../escape' });
      } catch (err: any) {
        unixEscapeRejected = true;
        unixErrorMsg = err?.message ?? String(err);
      }

      let winEscapeRejected = false;
      let winErrorMsg = '';
      try {
        await wsClient.call('project.open', { projectId: '..\\..\\Windows' });
      } catch (err: any) {
        winEscapeRejected = true;
        winErrorMsg = err?.message ?? String(err);
      }

      flow6 = {
        flowId: 'FLOW-6-PATH-TRAVERSAL-NEGATIVE-CONTROL',
        name: 'Path Traversal Negative Control (project.open ../escape Rejected)',
        passed:
          unixEscapeRejected &&
          winEscapeRejected &&
          !unixErrorMsg.includes('RPC_TIMEOUT') &&
          !winErrorMsg.includes('RPC_TIMEOUT'),
        durationMs: +(performance.now() - f6Start).toFixed(2),
        metrics: {
          unixEscapeRejected,
          unixErrorMsg,
          winEscapeRejected,
          winErrorMsg
        }
      };
    } catch (err: any) {
      flow6 = {
        flowId: 'FLOW-6-PATH-TRAVERSAL-NEGATIVE-CONTROL',
        name: 'Path Traversal Negative Control (project.open ../escape Rejected)',
        passed: false,
        durationMs: +(performance.now() - f6Start).toFixed(2),
        metrics: {},
        error: err?.message ?? String(err)
      };
    }
    console.log(`[M6-E2E] Flow 6 (Path Traversal Negative Control): ${flow6.passed ? 'PASSED' : 'FAILED'} (${flow6.durationMs}ms)`);

    const allFlows = [flow1, flow2, flow3, flow4, flow5, flow6];
    const passedFlows = allFlows.filter((f) => f.passed).length;
    const zeroErrors = uncaughtPageErrors.length === 0 && consoleErrors.length === 0;
    const verdict = passedFlows === allFlows.length && zeroErrors ? 'PASSED' : 'FAILED';
    const failedNames = allFlows.filter((f) => !f.passed).map((f) => f.flowId);
    const failureReason =
      verdict === 'FAILED'
        ? [
            failedNames.length > 0 ? `Failed flows: ${failedNames.join(', ')}` : '',
            uncaughtPageErrors.length > 0 ? `Uncaught page errors: ${uncaughtPageErrors.length}` : '',
            consoleErrors.length > 0 ? `Console errors: ${consoleErrors.length}` : ''
          ]
            .filter(Boolean)
            .join(' | ')
        : undefined;

    return {
      suiteId: 'M6-WORKSPACE-EDITOR-AI-DIRECTOR-E2E',
      standard: 'ISO/IEC/IEEE 29148:2018 (M6 Real Headless Chrome CDP + Real Disk Workspace + Daemon WS)',
      evaluatedAt: new Date().toISOString(),
      daemonPort: studio.daemonPort,
      viewportUrl: studio.viewportUrl,
      uncaughtPageErrors,
      consoleErrors,
      flows: {
        flow1_workspaceListCreateOpenAndCodeLoad: flow1,
        flow2_codeToDiskToTimelineSync: flow2,
        flow3_syntaxErrorGuardPreservesDisk: flow3,
        flow4_aiDirectorLocalAstAndOpaqueGuard: flow4,
        flow5_aiDirectorSpringFixClearsHb17: flow5,
        flow6_pathTraversalNegativeControl: flow6
      },
      passedFlows,
      totalFlows: allFlows.length,
      verdict,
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
    if (prevWorkspaceRoot === undefined) {
      delete process.env.VAC_WORKSPACE_ROOT;
    } else {
      process.env.VAC_WORKSPACE_ROOT = prevWorkspaceRoot;
    }
    if (tempWorkspace) {
      tempWorkspace.cleanup();
    }
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  runM6WorkspaceE2ESuite()
    .then((summary) => {
      console.log(JSON.stringify(summary, null, 2));
      process.exit(summary.verdict === 'PASSED' ? 0 : 1);
    })
    .catch((err) => {
      console.error('[M6-E2E-FATAL]', err);
      process.exit(1);
    });
}
