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

    const allFlows = [flow1, flow2, flow3, flow4, flow5, flow6];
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
        flow6_bilingualScreenshots: flow6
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
