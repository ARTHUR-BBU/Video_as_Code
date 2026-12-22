/**
 * Video-as-Code Studio - M5 Apple × Antigravity Shell & Bilingual EN/中文 E2E Suite
 * Standard: ISO/IEC/IEEE 29148:2018 | Real Headless Chrome (CDP) + Live WS Daemon
 *
 * Verifies all M5 Shell & i18n acceptance criteria with zero mocked browser assertions:
 *  - Flow 1: Default ZH boot (clean localStorage -> Chinese UI copy + --vac-bg-canvas token loaded)
 *  - Flow 2: Bilingual persistence (real click EN -> reload -> persists en; click 中文 -> reload -> persists zh)
 *  - Flow 3: Zero horizontal overflow at 1440×900 and 1280×720 in BOTH zh and en
 *  - Flow 4: Left & Right drawer collapse/expand + Right Inspector tabs (hud / inspector / ai / code)
 *  - Flow 5: Export Pre-Flight Modal live RPC check + HB17 block/fix flow
 *  - Flow 6: Real 1440×900 screenshots captured in BOTH zh and en under reports/m5/
 *  - Global invariant: 0 console errors, 0 uncaught page errors
 */

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { launchStudio, type StudioInstance } from '../server/studio_launcher.js';
import { ChromeCdpHarness } from './chrome_cdp_harness.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

export interface M5FlowResult {
  flowId: string;
  name: string;
  passed: boolean;
  durationMs: number;
  metrics: Record<string, unknown>;
  error?: string;
}

export interface M5ShellE2ESummary {
  suiteId: 'M5-APPLE-ANTIGRAVITY-SHELL-E2E';
  standard: 'ISO/IEC/IEEE 29148:2018 (M5 Real Headless Chrome CDP + Daemon WS)';
  evaluatedAt: string;
  daemonPort: number;
  viewportUrl: string;
  uncaughtPageErrors: string[];
  consoleErrors: string[];
  screenshots: {
    zhPath: string;
    zhBytes: number;
    enPath: string;
    enBytes: number;
  };
  flows: {
    flow1_defaultZhAndTokens: M5FlowResult;
    flow2_bilingualPersistence: M5FlowResult;
    flow3_zeroHorizontalOverflow: M5FlowResult;
    flow4_drawersAndInspectorTabs: M5FlowResult;
    flow5_exportPreflightModalRpcAndHb17Fix: M5FlowResult;
    flow6_bilingualScreenshots: M5FlowResult;
    flow7_m51UatPolishVerification: M5FlowResult;
  };
  passedFlows: number;
  totalFlows: number;
  verdict: 'PASSED' | 'FAILED';
  failureReason?: string;
}

async function setViewportSize(
  harness: ChromeCdpHarness,
  width: number,
  height: number
): Promise<void> {
  await harness.send('Emulation.setDeviceMetricsOverride', {
    width,
    height,
    deviceScaleFactor: 1,
    mobile: false
  });
  await harness.evaluate(
    `new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)))`,
    true
  );
}

async function captureViewportScreenshot(
  harness: ChromeCdpHarness,
  outPath: string
): Promise<number> {
  const dir = path.dirname(outPath);
  if (!fs.existsSync(dir)) {
    fs.mkdirSync(dir, { recursive: true });
  }
  const result = await harness.send('Page.captureScreenshot', {
    format: 'png',
    fromSurface: true
  });
  const buf = Buffer.from(result.data, 'base64');
  fs.writeFileSync(outPath, buf);
  return buf.length;
}

export async function runM5ShellE2ESuite(): Promise<M5ShellE2ESummary> {
  console.log('\n' + '='.repeat(84));
  console.log('M5 APPLE x ANTIGRAVITY SHELL & BILINGUAL i18n E2E SUITE (REAL CHROME CDP)');
  console.log('='.repeat(84));

  let studio: StudioInstance | null = null;
  let harness: ChromeCdpHarness | null = null;

  const uncaughtPageErrors: string[] = [];
  const consoleErrors: string[] = [];

  const repoRoot = path.resolve(__dirname, '..', '..');
  const zhScreenshotPath = path.join(repoRoot, 'reports', 'm5', 'vac_studio_m5_zh.png');
  const enScreenshotPath = path.join(repoRoot, 'reports', 'm5', 'vac_studio_m5_en.png');
  let zhScreenshotBytes = 0;
  let enScreenshotBytes = 0;

  try {
    studio = await launchStudio({
      viewportPort: 8855,
      daemonStartPort: 9720,
      daemonEndPort: 9740
    });
    console.log(`[M5-E2E] Studio live: viewport=${studio.viewportUrl}, daemonPort=${studio.daemonPort}`);

    harness = new ChromeCdpHarness(9229);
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

    await setViewportSize(harness, 1440, 900);
    await harness.navigate(studio.viewportUrl);
    await harness.waitForCondition(
      `Boolean(window.__VAC_STUDIO_READY__ && window.__VAC_TELEMETRY__ && document.querySelector('[data-testid="vac-top-command-bar"]'))`,
      15000,
      50
    );
    await harness.waitForCondition(
      `Boolean(window.__VAC_DISCOVERY_DONE__ && document.body.innerText.includes('Port ${studio.daemonPort} Connected'))`,
      12000,
      50
    );

    // Ensure clean localStorage before Flow 1
    await harness.evaluate(`
      window.localStorage.removeItem('vac_studio_lang');
      window.localStorage.removeItem('vac_studio_left_drawer_open');
      window.localStorage.removeItem('vac_studio_right_drawer_open');
    `);
    await harness.send('Page.reload', { ignoreCache: true });
    await harness.waitForCondition(
      `Boolean(window.__VAC_STUDIO_READY__ && window.__VAC_DISCOVERY_DONE__ && document.querySelector('[data-testid="vac-top-command-bar"]'))`,
      15000,
      50
    );

    // ------------------------------------------------------------------------
    // Flow 1: Default ZH boot + --vac-bg-canvas token + valid backdropFilter + localized timeline
    // ------------------------------------------------------------------------
    const f1Start = performance.now();
    let flow1: M5FlowResult;
    try {
      const state = await harness.evaluate<{
        shellLocale: string | null;
        docLang: string;
        vacBgCanvas: string;
        topBarBackdropFilter: string;
        exportBtnText: string;
        splitDiffText: string;
        timelineGutterText: string;
        zhPressed: string | null;
      }>(`(() => {
        const shell = document.querySelector('[data-testid="vac-studio-shell"]');
        const rootStyle = getComputedStyle(document.documentElement);
        const topBar = document.querySelector('[data-testid="vac-top-command-bar"]');
        const topBarStyle = topBar ? getComputedStyle(topBar) : null;
        const exportBtn = document.querySelector('[data-testid="vac-render-btn"]');
        const splitBtn = document.querySelector('[data-testid="vac-split-diff-toggle"]');
        const gutter = document.querySelector('[data-testid="vac-timeline-gutter"]');
        const zhBtn = document.querySelector('[data-testid="lang-btn-zh"]');
        return {
          shellLocale: shell?.getAttribute('data-locale') ?? null,
          docLang: document.documentElement.lang,
          vacBgCanvas: rootStyle.getPropertyValue('--vac-bg-canvas').trim().toUpperCase(),
          topBarBackdropFilter: topBarStyle?.backdropFilter ?? topBarStyle?.webkitBackdropFilter ?? 'none',
          exportBtnText: exportBtn?.textContent?.trim() ?? '',
          splitDiffText: splitBtn?.textContent?.trim() ?? '',
          timelineGutterText: gutter?.textContent?.trim() ?? '',
          zhPressed: zhBtn?.getAttribute('aria-pressed') ?? null
        };
      })()`);

      const f1Pass =
        state.shellLocale === 'zh' &&
        state.docLang === 'zh-CN' &&
        state.vacBgCanvas === '#0D0E11' &&
        state.topBarBackdropFilter.includes('blur(20px)') &&
        state.exportBtnText.includes('导出视频') &&
        state.splitDiffText.includes('对比视图') &&
        state.timelineGutterText.includes('分镜场景') &&
        state.timelineGutterText.includes('实时遥测') &&
        state.zhPressed === 'true';

      flow1 = {
        flowId: 'FLOW-1-DEFAULT-ZH-TOKENS',
        name: 'Default ZH Boot & --vac-bg-canvas Token Loaded',
        passed: f1Pass,
        durationMs: +(performance.now() - f1Start).toFixed(2),
        metrics: state
      };
    } catch (err: any) {
      flow1 = {
        flowId: 'FLOW-1-DEFAULT-ZH-TOKENS',
        name: 'Default ZH Boot & --vac-bg-canvas Token Loaded',
        passed: false,
        durationMs: +(performance.now() - f1Start).toFixed(2),
        metrics: {},
        error: err?.message ?? String(err)
      };
    }
    console.log(`[M5-E2E] Flow 1 (Default ZH + Tokens): ${flow1.passed ? 'PASSED' : 'FAILED'} (${flow1.durationMs}ms)`);

    // ------------------------------------------------------------------------
    // Flow 2: Real click EN -> reload -> persists en; click 中文 -> reload -> persists zh
    // ------------------------------------------------------------------------
    const f2Start = performance.now();
    let flow2: M5FlowResult;
    try {
      await harness.evaluate(`document.querySelector('[data-testid="lang-btn-en"]')?.click()`);
      await harness.waitForCondition(
        `document.querySelector('[data-testid="vac-studio-shell"]')?.getAttribute('data-locale') === 'en'`,
        5000,
        30
      );

      await harness.send('Page.reload', { ignoreCache: false });
      await harness.waitForCondition(
        `Boolean(window.__VAC_STUDIO_READY__ && document.querySelector('[data-testid="vac-studio-shell"]'))`,
        15000,
        50
      );

      const afterEnReload = await harness.evaluate<{
        locale: string | null;
        stored: string | null;
        exportText: string;
      }>(`(() => ({
        locale: document.querySelector('[data-testid="vac-studio-shell"]')?.getAttribute('data-locale') ?? null,
        stored: window.localStorage.getItem('vac_studio_lang'),
        exportText: document.querySelector('[data-testid="vac-render-btn"]')?.textContent?.trim() ?? ''
      }))()`);

      await harness.evaluate(`document.querySelector('[data-testid="lang-btn-zh"]')?.click()`);
      await harness.waitForCondition(
        `document.querySelector('[data-testid="vac-studio-shell"]')?.getAttribute('data-locale') === 'zh'`,
        5000,
        30
      );

      await harness.send('Page.reload', { ignoreCache: false });
      await harness.waitForCondition(
        `Boolean(window.__VAC_STUDIO_READY__ && window.__VAC_DISCOVERY_DONE__ && document.querySelector('[data-testid="vac-studio-shell"]'))`,
        15000,
        50
      );

      const afterZhReload = await harness.evaluate<{
        locale: string | null;
        stored: string | null;
        exportText: string;
      }>(`(() => ({
        locale: document.querySelector('[data-testid="vac-studio-shell"]')?.getAttribute('data-locale') ?? null,
        stored: window.localStorage.getItem('vac_studio_lang'),
        exportText: document.querySelector('[data-testid="vac-render-btn"]')?.textContent?.trim() ?? ''
      }))()`);

      const f2Pass =
        afterEnReload.locale === 'en' &&
        afterEnReload.stored === 'en' &&
        afterEnReload.exportText.includes('Export') &&
        afterZhReload.locale === 'zh' &&
        afterZhReload.stored === 'zh' &&
        afterZhReload.exportText.includes('导出视频');

      flow2 = {
        flowId: 'FLOW-2-BILINGUAL-PERSISTENCE',
        name: 'Bilingual EN/中文 Click & Reload Persistence',
        passed: f2Pass,
        durationMs: +(performance.now() - f2Start).toFixed(2),
        metrics: { afterEnReload, afterZhReload }
      };
    } catch (err: any) {
      flow2 = {
        flowId: 'FLOW-2-BILINGUAL-PERSISTENCE',
        name: 'Bilingual EN/中文 Click & Reload Persistence',
        passed: false,
        durationMs: +(performance.now() - f2Start).toFixed(2),
        metrics: {},
        error: err?.message ?? String(err)
      };
    }
    console.log(`[M5-E2E] Flow 2 (Bilingual Persistence): ${flow2.passed ? 'PASSED' : 'FAILED'} (${flow2.durationMs}ms)`);

    // ------------------------------------------------------------------------
    // Flow 3: Zero horizontal overflow at 1440×900 & 1280×720 in BOTH zh and en
    // ------------------------------------------------------------------------
    const f3Start = performance.now();
    let flow3: M5FlowResult;
    try {
      const checks: Array<{
        locale: 'zh' | 'en';
        width: number;
        height: number;
        scrollWidth: number;
        innerWidth: number;
        passed: boolean;
      }> = [];

      for (const loc of ['zh', 'en'] as const) {
        await harness.evaluate(`document.querySelector('[data-testid="lang-btn-${loc}"]')?.click()`);
        await harness.waitForCondition(
          `document.querySelector('[data-testid="vac-studio-shell"]')?.getAttribute('data-locale') === '${loc}'`,
          5000,
          30
        );
        for (const [w, h] of [
          [1440, 900],
          [1280, 720]
        ] as const) {
          await setViewportSize(harness, w, h);
          const m = await harness.evaluate<{ scrollWidth: number; innerWidth: number }>(`(() => ({
            scrollWidth: document.documentElement.scrollWidth,
            innerWidth: window.innerWidth
          }))()`);
          checks.push({
            locale: loc,
            width: w,
            height: h,
            scrollWidth: m.scrollWidth,
            innerWidth: m.innerWidth,
            passed: m.scrollWidth <= m.innerWidth
          });
        }
      }

      // Restore 1440×900 and zh
      await setViewportSize(harness, 1440, 900);
      await harness.evaluate(`document.querySelector('[data-testid="lang-btn-zh"]')?.click()`);
      await harness.waitForCondition(
        `document.querySelector('[data-testid="vac-studio-shell"]')?.getAttribute('data-locale') === 'zh'`,
        5000,
        30
      );

      const f3Pass = checks.length === 4 && checks.every((c) => c.passed);
      flow3 = {
        flowId: 'FLOW-3-ZERO-HORIZONTAL-OVERFLOW',
        name: 'Zero Horizontal Overflow (1440×900 & 1280×720 × ZH/EN)',
        passed: f3Pass,
        durationMs: +(performance.now() - f3Start).toFixed(2),
        metrics: { checks }
      };
    } catch (err: any) {
      flow3 = {
        flowId: 'FLOW-3-ZERO-HORIZONTAL-OVERFLOW',
        name: 'Zero Horizontal Overflow (1440×900 & 1280×720 × ZH/EN)',
        passed: false,
        durationMs: +(performance.now() - f3Start).toFixed(2),
        metrics: {},
        error: err?.message ?? String(err)
      };
    }
    console.log(`[M5-E2E] Flow 3 (Zero Horizontal Overflow): ${flow3.passed ? 'PASSED' : 'FAILED'} (${flow3.durationMs}ms)`);

    // ------------------------------------------------------------------------
    // Flow 4: Left & Right Drawer Collapse/Persistence + Right Inspector Tabs (zero clipping)
    // ------------------------------------------------------------------------
    const f4Start = performance.now();
    let flow4: M5FlowResult;
    try {
      // Collapse both drawers and verify persistence across reload
      await harness.evaluate(`document.querySelector('[data-testid="left-drawer-toggle"]')?.click()`);
      await harness.waitForCondition(
        `document.querySelector('[data-testid="left-activity-drawer"]')?.getAttribute('data-drawer-open') === 'false'`,
        3000,
        30
      );
      await harness.evaluate(`document.querySelector('[data-testid="right-drawer-toggle"]')?.click()`);
      await harness.waitForCondition(
        `document.querySelector('[data-testid="right-inspector-drawer"]')?.getAttribute('data-collapsed') === 'true'`,
        3000,
        30
      );

      await harness.send('Page.reload', { ignoreCache: false });
      await harness.waitForCondition(
        `Boolean(window.__VAC_STUDIO_READY__ && window.__VAC_DISCOVERY_DONE__ && document.querySelector('[data-testid="left-activity-drawer"]'))`,
        15000,
        50
      );

      const persistedCollapsed = await harness.evaluate<{
        leftOpen: string | null;
        rightCollapsed: string | null;
        storedLeft: string | null;
        storedRight: string | null;
      }>(`(() => ({
        leftOpen: document.querySelector('[data-testid="left-activity-drawer"]')?.getAttribute('data-drawer-open') ?? null,
        rightCollapsed: document.querySelector('[data-testid="right-inspector-drawer"]')?.getAttribute('data-collapsed') ?? null,
        storedLeft: window.localStorage.getItem('vac_studio_left_drawer_open'),
        storedRight: window.localStorage.getItem('vac_studio_right_drawer_open')
      }))()`);

      // Expand both drawers back open
      await harness.evaluate(`document.querySelector('[data-testid="left-drawer-toggle"]')?.click()`);
      await harness.waitForCondition(
        `document.querySelector('[data-testid="left-activity-drawer"]')?.getAttribute('data-drawer-open') === 'true'`,
        3000,
        30
      );
      await harness.evaluate(`document.querySelector('[data-testid="right-drawer-toggle"]')?.click()`);
      await harness.waitForCondition(
        `document.querySelector('[data-testid="right-inspector-drawer"]')?.getAttribute('data-collapsed') === 'false'`,
        3000,
        30
      );

      // Verify zero tab label clipping in BOTH zh and en
      const tabTruncationChecks: Record<string, boolean> = {};
      for (const loc of ['zh', 'en'] as const) {
        await harness.evaluate(`document.querySelector('[data-testid="lang-btn-${loc}"]')?.click()`);
        await harness.waitForCondition(
          `document.querySelector('[data-testid="vac-studio-shell"]')?.getAttribute('data-locale') === '${loc}'`,
          5000,
          30
        );
        const noClip = await harness.evaluate<boolean>(`(() => {
          const tabs = ['hud', 'inspector', 'ai', 'code'];
          return tabs.every((id) => {
            const btn = document.querySelector('[data-testid="inspector-tab-' + id + '"]');
            const span = btn?.querySelector('span');
            return Boolean(btn && span && span.scrollWidth <= span.clientWidth + 1 && btn.scrollWidth <= btn.clientWidth + 1);
          });
        })()`);
        tabTruncationChecks[loc] = noClip;
      }
      await harness.evaluate(`document.querySelector('[data-testid="lang-btn-zh"]')?.click()`);
      await harness.waitForCondition(
        `document.querySelector('[data-testid="vac-studio-shell"]')?.getAttribute('data-locale') === 'zh'`,
        5000,
        30
      );

      const visitedTabs: Record<string, boolean> = {};
      for (const tabId of ['inspector', 'ai', 'code', 'hud'] as const) {
        await harness.evaluate(`document.querySelector('[data-testid="inspector-tab-${tabId}"]')?.click()`);
        await harness.waitForCondition(
          `document.querySelector('[data-testid="inspector-tab-${tabId}"]')?.getAttribute('data-active') === 'true'`,
          3000,
          30
        );
        const tabCheck = await harness.evaluate<boolean>(`(() => {
          const drawer = document.querySelector('[data-testid="right-inspector-drawer"]');
          if (!drawer) return false;
          if ('${tabId}' === 'hud') return Boolean(document.querySelector('[data-testid="anti-slop-hud-panel"]'));
          if ('${tabId}' === 'code') return drawer.innerText.includes('Composition') || drawer.innerText.includes('SPRING_CONFIG');
          if ('${tabId}' === 'ai') return drawer.innerText.includes('Antigravity AI');
          return drawer.innerText.includes('1920') || drawer.innerText.includes('MDZ');
        })()`);
        visitedTabs[tabId] = tabCheck;
      }

      const f4Pass =
        persistedCollapsed.leftOpen === 'false' &&
        persistedCollapsed.rightCollapsed === 'true' &&
        persistedCollapsed.storedLeft === 'false' &&
        persistedCollapsed.storedRight === 'false' &&
        Object.values(tabTruncationChecks).every(Boolean) &&
        Object.values(visitedTabs).every(Boolean);
      flow4 = {
        flowId: 'FLOW-4-DRAWERS-AND-INSPECTOR-TABS',
        name: 'Left/Right Drawer Persistence + Right Inspector Tabs (Zero Clipping)',
        passed: f4Pass,
        durationMs: +(performance.now() - f4Start).toFixed(2),
        metrics: { persistedCollapsed, tabTruncationChecks, visitedTabs }
      };
    } catch (err: any) {
      flow4 = {
        flowId: 'FLOW-4-DRAWERS-AND-INSPECTOR-TABS',
        name: 'Left/Right Drawer Collapse & Right Inspector Tabs (HUD/Inspector/AI/Code)',
        passed: false,
        durationMs: +(performance.now() - f4Start).toFixed(2),
        metrics: {},
        error: err?.message ?? String(err)
      };
    }
    console.log(`[M5-E2E] Flow 4 (Drawers & Inspector Tabs): ${flow4.passed ? 'PASSED' : 'FAILED'} (${flow4.durationMs}ms)`);

    // ------------------------------------------------------------------------
    // Flow 5: Export Pre-Flight Modal live RPC check + HB17 block/fix flow
    // ------------------------------------------------------------------------
    const f5Start = performance.now();
    let flow5: M5FlowResult;
    try {
      await harness.evaluate(`document.querySelector('[data-testid="vac-render-btn"]')?.click()`);
      await harness.waitForCondition(
        `Boolean(document.querySelector('[data-testid="export-preflight-modal"]') && document.querySelector('[data-testid="preflight-ready-banner"]') && document.querySelector('[data-testid="vac-render-status"]')?.textContent?.trim()?.startsWith('READY'))`,
        8000,
        40
      );

      const initialReady = await harness.evaluate<{
        modalOpen: boolean;
        modalBackdropFilter: string;
        readyBanner: boolean;
        renderStatusText: string;
      }>(`(() => {
        const modal = document.querySelector('[data-testid="export-preflight-modal"]');
        const mStyle = modal ? getComputedStyle(modal) : null;
        return {
          modalOpen: Boolean(modal),
          modalBackdropFilter: mStyle?.backdropFilter ?? mStyle?.webkitBackdropFilter ?? 'none',
          readyBanner: Boolean(document.querySelector('[data-testid="preflight-ready-banner"]')),
          renderStatusText: document.querySelector('[data-testid="vac-render-status"]')?.textContent?.trim() ?? ''
        };
      })()`);

      // Inject HB17 overshoot while modal is open -> verify BLOCKED banner + fix button
      await harness.evaluate(`window.__VAC_TELEMETRY__.injectTestScenario('hb17-overshoot')`);
      await harness.waitForCondition(
        `Boolean(document.querySelector('[data-testid="preflight-blocked-banner"]') && document.querySelector('[data-testid="preflight-apply-damping-btn"]'))`,
        5000,
        30
      );

      const blockedState = await harness.evaluate<{
        blockedBanner: boolean;
        exitCodeText: string;
        fixBtnVisible: boolean;
      }>(`(() => ({
        blockedBanner: Boolean(document.querySelector('[data-testid="preflight-blocked-banner"]')),
        exitCodeText: document.querySelector('[data-testid="preflight-exit-code"]')?.textContent?.trim() ?? '',
        fixBtnVisible: Boolean(document.querySelector('[data-testid="preflight-apply-damping-btn"]'))
      }))()`);

      // Click one-click damping fix inside modal -> triggers applyDampingFix + live render.preflight RPC -> READY
      await harness.evaluate(`document.querySelector('[data-testid="preflight-apply-damping-btn"]')?.click()`);
      await harness.waitForCondition(
        `Boolean(document.querySelector('[data-testid="preflight-ready-banner"]')) && document.querySelector('[data-testid="vac-render-btn"]')?.getAttribute('data-export-locked') === 'false'`,
        8000,
        40
      );

      // Close modal via Escape key
      await harness.evaluate(`window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }))`);
      await harness.waitForCondition(
        `!document.querySelector('[data-testid="export-preflight-modal"]')`,
        3000,
        30
      );

      const f5Pass =
        initialReady.modalOpen &&
        initialReady.modalBackdropFilter.includes('blur(20px)') &&
        initialReady.readyBanner &&
        initialReady.renderStatusText.startsWith('READY') &&
        blockedState.blockedBanner &&
        blockedState.exitCodeText.includes('HB17') &&
        blockedState.fixBtnVisible;

      flow5 = {
        flowId: 'FLOW-5-EXPORT-PREFLIGHT-MODAL-RPC-HB17',
        name: 'Export Pre-Flight Modal Live RPC + HB17 Block/Fix Flow',
        passed: f5Pass,
        durationMs: +(performance.now() - f5Start).toFixed(2),
        metrics: { initialReady, blockedState, clearedToReady: true }
      };
    } catch (err: any) {
      flow5 = {
        flowId: 'FLOW-5-EXPORT-PREFLIGHT-MODAL-RPC-HB17',
        name: 'Export Pre-Flight Modal Live RPC + HB17 Block/Fix Flow',
        passed: false,
        durationMs: +(performance.now() - f5Start).toFixed(2),
        metrics: {},
        error: err?.message ?? String(err)
      };
    }
    console.log(`[M5-E2E] Flow 5 (Export Pre-Flight Modal): ${flow5.passed ? 'PASSED' : 'FAILED'} (${flow5.durationMs}ms)`);

    // ------------------------------------------------------------------------
    // Flow 6: Capture real Studio 1440×900 screenshots in BOTH ZH and EN
    // ------------------------------------------------------------------------
    const f6Start = performance.now();
    let flow6: M5FlowResult;
    try {
      await setViewportSize(harness, 1440, 900);
      await harness.evaluate(`window.__VAC_TELEMETRY__.injectTestScenario('reset')`);

      // ZH screenshot
      await harness.evaluate(`document.querySelector('[data-testid="lang-btn-zh"]')?.click()`);
      await harness.waitForCondition(
        `document.querySelector('[data-testid="vac-studio-shell"]')?.getAttribute('data-locale') === 'zh'`,
        5000,
        30
      );
      await new Promise((r) => setTimeout(r, 200));
      zhScreenshotBytes = await captureViewportScreenshot(harness, zhScreenshotPath);

      // EN screenshot
      await harness.evaluate(`document.querySelector('[data-testid="lang-btn-en"]')?.click()`);
      await harness.waitForCondition(
        `document.querySelector('[data-testid="vac-studio-shell"]')?.getAttribute('data-locale') === 'en'`,
        5000,
        30
      );
      await new Promise((r) => setTimeout(r, 200));
      enScreenshotBytes = await captureViewportScreenshot(harness, enScreenshotPath);

      // Restore ZH default
      await harness.evaluate(`document.querySelector('[data-testid="lang-btn-zh"]')?.click()`);

      const f6Pass = zhScreenshotBytes > 10000 && enScreenshotBytes > 10000;
      flow6 = {
        flowId: 'FLOW-6-BILINGUAL-SCREENSHOTS',
        name: 'Capture Real 1440×900 Screenshots in ZH and EN',
        passed: f6Pass,
        durationMs: +(performance.now() - f6Start).toFixed(2),
        metrics: {
          zhPath: 'reports/m5/vac_studio_m5_zh.png',
          zhBytes: zhScreenshotBytes,
          enPath: 'reports/m5/vac_studio_m5_en.png',
          enBytes: enScreenshotBytes
        }
      };
    } catch (err: any) {
      flow6 = {
        flowId: 'FLOW-6-BILINGUAL-SCREENSHOTS',
        name: 'Capture Real 1440×900 Screenshots in ZH and EN',
        passed: false,
        durationMs: +(performance.now() - f6Start).toFixed(2),
        metrics: {},
        error: err?.message ?? String(err)
      };
    }
    console.log(`[M5-E2E] Flow 6 (Bilingual Screenshots): ${flow6.passed ? 'PASSED' : 'FAILED'} (${flow6.durationMs}ms)`);

    // ------------------------------------------------------------------------
    // Flow 7: M5.1 UAT Polish Verification
    //   1. Engine-Synced 5-Track Timeline + Explorer (Remotion -> HyperFrames -> Vector/SVG)
    //   2. Spacebar Play/Pause shortcut + Armory search input guard
    //   3. Aspect Ratio Switcher (9:16, 1:1, 4:5, 16:9) + real bounding box ratio + zero overflow
    //   4. Stage Fullscreen Toggle (data-fullscreen true -> false)
    // ------------------------------------------------------------------------
    const f7Start = performance.now();
    let flow7: M5FlowResult;
    try {
      await setViewportSize(harness, 1440, 900);

      // 7.1 Engine-Synced 5-Track Timeline & Explorer
      const engineChecks: Record<string, { timelineEngine: string | null; sceneIds: string[]; explorerSceneIds: string[] }> = {};
      for (const eng of ['remotion', 'hyperframes', 'motion2code'] as const) {
        await harness.evaluate(`document.querySelector('[data-testid="engine-tab-${eng}"]')?.click()`);
        await harness.waitForCondition(
          `document.querySelector('[data-testid="vac-rigid-timeline"]')?.getAttribute('data-active-engine') === '${eng}'`,
          5000,
          30
        );
        const snap = await harness.evaluate<{
          timelineEngine: string | null;
          sceneIds: string[];
          explorerSceneIds: string[];
        }>(`(() => {
          const tl = document.querySelector('[data-testid="vac-rigid-timeline"]');
          const sceneIds = Array.from(document.querySelectorAll('[data-testid^="scene-block-"]'))
            .map((el) => el.getAttribute('data-scene-id') || '');
          const explorerSceneIds = Array.from(document.querySelectorAll('[data-testid^="explorer-scene-"]'))
            .map((el) => el.getAttribute('data-testid')?.replace('explorer-scene-', '') || '');
          return {
            timelineEngine: tl?.getAttribute('data-active-engine') ?? null,
            sceneIds,
            explorerSceneIds
          };
        })()`);
        engineChecks[eng] = snap;
      }
      // Restore Remotion default engine
      await harness.evaluate(`document.querySelector('[data-testid="engine-tab-remotion"]')?.click()`);
      await harness.waitForCondition(
        `document.querySelector('[data-testid="vac-rigid-timeline"]')?.getAttribute('data-active-engine') === 'remotion'`,
        5000,
        30
      );

      const engineSyncPassed =
        engineChecks.remotion.timelineEngine === 'remotion' &&
        engineChecks.remotion.sceneIds.includes('scene-01') &&
        engineChecks.remotion.explorerSceneIds.includes('scene-01') &&
        engineChecks.hyperframes.timelineEngine === 'hyperframes' &&
        engineChecks.hyperframes.sceneIds.includes('hf-clip-01') &&
        engineChecks.hyperframes.sceneIds.includes('hf-clip-03') &&
        engineChecks.hyperframes.explorerSceneIds.includes('hf-clip-01') &&
        engineChecks.motion2code.timelineEngine === 'motion2code' &&
        engineChecks.motion2code.sceneIds.includes('svg-scene-01') &&
        engineChecks.motion2code.explorerSceneIds.includes('svg-scene-01');

      // 7.2 Spacebar Play/Pause Shortcut + Input Guard
      // Ensure paused and focus is not on an input
      await harness.evaluate(`(() => {
        if (document.activeElement && typeof document.activeElement.blur === 'function') {
          document.activeElement.blur();
        }
        if (document.querySelector('[data-testid="vac-floating-transport"]')?.getAttribute('data-playing') === 'true') {
          document.querySelector('[data-testid="vac-transport-play"]')?.click();
        }
      })()`);
      await harness.waitForCondition(
        `document.querySelector('[data-testid="vac-floating-transport"]')?.getAttribute('data-playing') === 'false'`,
        3000,
        30
      );

      // Dispatch real Space key via CDP Input.dispatchKeyEvent -> should start playing
      await harness.send('Input.dispatchKeyEvent', {
        type: 'keyDown',
        key: ' ',
        code: 'Space',
        text: ' ',
        windowsVirtualKeyCode: 32,
        nativeVirtualKeyCode: 32
      });
      await harness.send('Input.dispatchKeyEvent', {
        type: 'keyUp',
        key: ' ',
        code: 'Space',
        windowsVirtualKeyCode: 32,
        nativeVirtualKeyCode: 32
      });
      await harness.waitForCondition(
        `document.querySelector('[data-testid="vac-floating-transport"]')?.getAttribute('data-playing') === 'true'`,
        3000,
        30
      );
      const playingAfterFirstSpace = await harness.evaluate<string | null>(
        `document.querySelector('[data-testid="vac-floating-transport"]')?.getAttribute('data-playing') ?? null`
      );

      // Dispatch Space again -> should pause
      await harness.send('Input.dispatchKeyEvent', {
        type: 'keyDown',
        key: ' ',
        code: 'Space',
        text: ' ',
        windowsVirtualKeyCode: 32,
        nativeVirtualKeyCode: 32
      });
      await harness.send('Input.dispatchKeyEvent', {
        type: 'keyUp',
        key: ' ',
        code: 'Space',
        windowsVirtualKeyCode: 32,
        nativeVirtualKeyCode: 32
      });
      await harness.waitForCondition(
        `document.querySelector('[data-testid="vac-floating-transport"]')?.getAttribute('data-playing') === 'false'`,
        3000,
        30
      );
      const playingAfterSecondSpace = await harness.evaluate<string | null>(
        `document.querySelector('[data-testid="vac-floating-transport"]')?.getAttribute('data-playing') ?? null`
      );

      // Switch Left Rail to Armory, focus search input, dispatch Space -> MUST NOT toggle playback
      await harness.evaluate(`document.querySelector('[data-testid="rail-tab-armory"]')?.click()`);
      await harness.waitForCondition(
        `Boolean(document.querySelector('[data-testid="armory-search-input"]'))`,
        3000,
        30
      );
      await harness.evaluate(`document.querySelector('[data-testid="armory-search-input"]')?.focus()`);
      await harness.send('Input.dispatchKeyEvent', {
        type: 'keyDown',
        key: ' ',
        code: 'Space',
        text: ' ',
        windowsVirtualKeyCode: 32,
        nativeVirtualKeyCode: 32
      });
      await harness.send('Input.dispatchKeyEvent', {
        type: 'keyUp',
        key: ' ',
        code: 'Space',
        windowsVirtualKeyCode: 32,
        nativeVirtualKeyCode: 32
      });
      await new Promise((r) => setTimeout(r, 120));
      const playingAfterInputSpace = await harness.evaluate<string | null>(
        `document.querySelector('[data-testid="vac-floating-transport"]')?.getAttribute('data-playing') ?? null`
      );
      // Switch back to Explorer tab and clear search
      await harness.evaluate(`(() => {
        document.querySelector('[data-testid="rail-tab-explorer"]')?.click();
      })()`);

      const spaceShortcutPassed =
        playingAfterFirstSpace === 'true' &&
        playingAfterSecondSpace === 'false' &&
        playingAfterInputSpace === 'false';

      // 7.3 Center Stage Aspect Ratio Switcher (9:16, 1:1, 4:5, 16:9)
      const ratioExpectations: Array<{ id: string; expected: number }> = [
        { id: '9:16', expected: 9 / 16 },
        { id: '1:1', expected: 1.0 },
        { id: '4:5', expected: 4 / 5 },
        { id: '16:9', expected: 16 / 9 }
      ];
      const aspectChecks: Array<{
        ratioId: string;
        attr: string | null;
        measuredRatio: number;
        expectedRatio: number;
        zeroOverflow: boolean;
        passed: boolean;
      }> = [];

      for (const { id, expected } of ratioExpectations) {
        await harness.evaluate(`document.querySelector('[data-testid="aspect-btn-${id}"]')?.click()`);
        await harness.waitForCondition(
          `document.querySelector('[data-testid="vac-stage-viewport"]')?.getAttribute('data-aspect-ratio') === '${id}'`,
          3000,
          30
        );
        // Wait for CSS transition (150ms) + layout settle
        await new Promise((r) => setTimeout(r, 220));
        const box = await harness.evaluate<{
          attr: string | null;
          width: number;
          height: number;
          containerWidth: number;
          containerHeight: number;
          scrollWidth: number;
          innerWidth: number;
        }>(`(() => {
          const vp = document.querySelector('[data-testid="vac-stage-viewport"]');
          const host = document.querySelector('[data-testid="vac-stage-container"]');
          const vpRect = vp ? vp.getBoundingClientRect() : { width: 0, height: 0 };
          const hostRect = host ? host.getBoundingClientRect() : { width: 0, height: 0 };
          return {
            attr: vp?.getAttribute('data-aspect-ratio') ?? null,
            width: vpRect.width,
            height: vpRect.height,
            containerWidth: hostRect.width,
            containerHeight: hostRect.height,
            scrollWidth: document.documentElement.scrollWidth,
            innerWidth: window.innerWidth
          };
        })()`);
        const measuredRatio = box.height > 0 ? +(box.width / box.height).toFixed(4) : 0;
        const ratioDelta = Math.abs(measuredRatio - expected);
        const zeroOverflow =
          box.scrollWidth <= box.innerWidth &&
          box.width <= box.containerWidth + 1 &&
          box.height <= box.containerHeight + 1;
        aspectChecks.push({
          ratioId: id,
          attr: box.attr,
          measuredRatio,
          expectedRatio: +expected.toFixed(4),
          zeroOverflow,
          passed: box.attr === id && ratioDelta <= 0.05 && zeroOverflow
        });
      }
      const aspectRatioPassed = aspectChecks.every((c) => c.passed);

      // 7.4 Center Stage Fullscreen Toggle
      const fsInitial = await harness.evaluate<string | null>(
        `document.querySelector('[data-testid="vac-stage-fullscreen-btn"]')?.getAttribute('data-fullscreen') ?? null`
      );
      await harness.evaluate(`document.querySelector('[data-testid="vac-stage-fullscreen-btn"]')?.click()`);
      await harness.waitForCondition(
        `document.querySelector('[data-testid="vac-stage-fullscreen-btn"]')?.getAttribute('data-fullscreen') === 'true'`,
        3000,
        30
      );
      const fsAfterEnter = await harness.evaluate<string | null>(
        `document.querySelector('[data-testid="vac-stage-fullscreen-btn"]')?.getAttribute('data-fullscreen') ?? null`
      );
      await harness.evaluate(`document.querySelector('[data-testid="vac-stage-fullscreen-btn"]')?.click()`);
      await harness.waitForCondition(
        `document.querySelector('[data-testid="vac-stage-fullscreen-btn"]')?.getAttribute('data-fullscreen') === 'false'`,
        3000,
        30
      );
      const fsAfterExit = await harness.evaluate<string | null>(
        `document.querySelector('[data-testid="vac-stage-fullscreen-btn"]')?.getAttribute('data-fullscreen') ?? null`
      );

      const fullscreenPassed =
        fsInitial === 'false' && fsAfterEnter === 'true' && fsAfterExit === 'false';

      const f7Pass =
        engineSyncPassed && spaceShortcutPassed && aspectRatioPassed && fullscreenPassed;

      flow7 = {
        flowId: 'FLOW-7-M51-UAT-POLISH',
        name: 'M5.1 UAT Verification (Engine Timeline Sync, Spacebar Guard, Aspect Ratios, Fullscreen)',
        passed: f7Pass,
        durationMs: +(performance.now() - f7Start).toFixed(2),
        metrics: {
          engineSyncPassed,
          engineChecks,
          spaceShortcutPassed,
          playingAfterFirstSpace,
          playingAfterSecondSpace,
          playingAfterInputSpace,
          aspectRatioPassed,
          aspectChecks,
          fullscreenPassed,
          fsInitial,
          fsAfterEnter,
          fsAfterExit
        }
      };
    } catch (err: any) {
      flow7 = {
        flowId: 'FLOW-7-M51-UAT-POLISH',
        name: 'M5.1 UAT Verification (Engine Timeline Sync, Spacebar Guard, Aspect Ratios, Fullscreen)',
        passed: false,
        durationMs: +(performance.now() - f7Start).toFixed(2),
        metrics: {},
        error: err?.message ?? String(err)
      };
    }
    console.log(`[M5-E2E] Flow 7 (M5.1 UAT Verification): ${flow7.passed ? 'PASSED' : 'FAILED'} (${flow7.durationMs}ms)`);

    const allFlows = [flow1, flow2, flow3, flow4, flow5, flow6, flow7];
    const passedFlows = allFlows.filter((f) => f.passed).length;
    const zeroBrowserErrors = uncaughtPageErrors.length === 0 && consoleErrors.length === 0;
    const allPassed = passedFlows === allFlows.length && zeroBrowserErrors;

    const failureReasons: string[] = [];
    for (const f of allFlows) {
      if (!f.passed) failureReasons.push(`${f.flowId}${f.error ? `: ${f.error}` : ''}`);
    }
    if (uncaughtPageErrors.length > 0) failureReasons.push(`uncaughtPageErrors(${uncaughtPageErrors.length})`);
    if (consoleErrors.length > 0) failureReasons.push(`consoleErrors(${consoleErrors.length})`);

    return {
      suiteId: 'M5-APPLE-ANTIGRAVITY-SHELL-E2E',
      standard: 'ISO/IEC/IEEE 29148:2018 (M5 Real Headless Chrome CDP + Daemon WS)',
      evaluatedAt: new Date().toISOString(),
      daemonPort: studio.daemonPort,
      viewportUrl: studio.viewportUrl,
      uncaughtPageErrors,
      consoleErrors,
      screenshots: {
        zhPath: 'reports/m5/vac_studio_m5_zh.png',
        zhBytes: zhScreenshotBytes,
        enPath: 'reports/m5/vac_studio_m5_en.png',
        enBytes: enScreenshotBytes
      },
      flows: {
        flow1_defaultZhAndTokens: flow1,
        flow2_bilingualPersistence: flow2,
        flow3_zeroHorizontalOverflow: flow3,
        flow4_drawersAndInspectorTabs: flow4,
        flow5_exportPreflightModalRpcAndHb17Fix: flow5,
        flow6_bilingualScreenshots: flow6,
        flow7_m51UatPolishVerification: flow7
      },
      passedFlows,
      totalFlows: allFlows.length,
      verdict: allPassed ? 'PASSED' : 'FAILED',
      failureReason: failureReasons.length > 0 ? failureReasons.join('; ') : undefined
    };
  } finally {
    if (harness) {
      await harness.closeAsync().catch(() => {});
    }
    if (studio) {
      await studio.stop().catch(() => {});
    }
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  runM5ShellE2ESuite()
    .then((summary) => {
      console.log(JSON.stringify(summary, null, 2));
      process.exit(summary.verdict === 'PASSED' ? 0 : 1);
    })
    .catch((err) => {
      console.error('[M5-E2E-FATAL]', err);
      process.exit(1);
    });
}
