/**
 * Video-as-Code Studio - Chrome DevTools Protocol (CDP) Test Automation Harness
 * Standard: ISO/IEC/IEEE 29148:2018 | Headless Chrome 157 Direct WebSocket Control
 * Eliminates synthetic mocks and executes live browser verification for:
 * 1. Viewport startup navigation & canvas interactive detection
 * 2. Remotion continuous 60fps zero-drop frame telemetry capture
 * 3. HyperFrames Three.js/GSAP deterministic postMessage seek verification
 */

import fs from 'node:fs';
import { spawn, spawnSync, ChildProcess } from 'node:child_process';
import { WebSocket } from 'ws';
import { createVacTempDir, VacTempDirHandle } from '../src/utils/vacTemp.js';

function resolveChromeBinary(): string {
  if (process.env.CHROME_PATH) {
    return process.env.CHROME_PATH;
  }
  if (process.platform === 'win32') {
    return 'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe';
  }
  for (const candidate of ['/usr/bin/google-chrome', '/usr/bin/chromium', '/usr/bin/chromium-browser']) {
    if (fs.existsSync(candidate)) return candidate;
  }
  return 'google-chrome';
}

export interface ChromeCdpOptions {
  enableBackgroundThrottling?: boolean;
  softwareGl?: boolean;
}

export class ChromeCdpHarness {
  public chrome: ChildProcess;
  public ws: WebSocket | null = null;
  public cdpPort: number;
  public targetId = '';
  private windowId: number | null = null;
  private msgId = 1;
  private spawnError: Error | null = null;
  private tempHandle: VacTempDirHandle;

  constructor(cdpPort = 9225, options: ChromeCdpOptions = {}) {
    this.cdpPort = cdpPort;
    const chromePath = resolveChromeBinary();
    this.tempHandle = createVacTempDir('cdp', { label: 'chrome' });
    const useSoftwareGl =
      options.softwareGl ??
      (process.platform !== 'win32' || process.env.CI === 'true' || process.env.VAC_CHROME_SOFTWARE_GL === '1');
    const args = [
      '--headless=new',
      `--user-data-dir=${this.tempHandle.dir}`,
      `--remote-debugging-port=${cdpPort}`,
      '--no-proxy-server',
      '--proxy-server=direct://',
      '--proxy-bypass-list=*',
      '--no-first-run',
      ...(options.enableBackgroundThrottling
        ? []
        : [
            '--disable-background-timer-throttling',
            '--disable-renderer-backgrounding',
            '--disable-backgrounding-occluded-windows'
          ]),
      '--disable-extensions',
      '--disable-sync',
      '--disable-default-apps',
      ...(options.enableBackgroundThrottling ? [] : ['--mute-audio']),
      '--enable-features=AudioContextKeepAlive',
      '--autoplay-policy=no-user-gesture-required',
      ...(useSoftwareGl ? ['--disable-gpu', '--no-sandbox', '--disable-dev-shm-usage'] : ['--disable-direct-composition']),
      useSoftwareGl ? '--window-size=1280,720' : '--window-size=1920,1080',
      'about:blank'
    ];
    this.chrome = spawn(chromePath, args);
    this.chrome.on('error', (err) => {
      this.spawnError = err;
    });
  }

  public getUserDataDir(): string {
    return this.tempHandle.dir;
  }

  async connect(timeoutMs = 15000): Promise<void> {
    const pollStart = performance.now();
    let wsUrl = '';
    while (performance.now() - pollStart < timeoutMs) {
      if (this.spawnError) {
        throw new Error(`CHROME_SPAWN_ERROR: ${this.spawnError.message}`);
      }
      try {
        const res = await fetch(`http://127.0.0.1:${this.cdpPort}/json/list`);
        const tabs = (await res.json()) as any[];
        if (tabs && tabs.length > 0 && tabs[0].webSocketDebuggerUrl) {
          wsUrl = tabs[0].webSocketDebuggerUrl;
          this.targetId = tabs[0].id || '';
          break;
        }
      } catch {
        await new Promise((r) => setTimeout(r, 40));
      }
    }

    if (!wsUrl) throw new Error(`CHROME_CDP_TIMEOUT: Cannot connect to CDP port ${this.cdpPort}`);

    this.ws = new WebSocket(wsUrl);
    await new Promise<void>((resolve, reject) => {
      this.ws!.on('open', () => resolve());
      this.ws!.on('error', reject);
    });

    this.ws.on('message', (raw) => {
      try {
        const msg = JSON.parse(raw.toString());
        if (msg.method === 'Runtime.exceptionThrown') {
          console.error('[BROWSER-EXCEPTION]', msg.params?.exceptionDetails?.text, msg.params?.exceptionDetails?.exception?.description);
        }
      } catch {}
    });

    await this.send('Page.enable');
    await this.send('Runtime.enable');
  }

  send(method: string, params: any = {}, timeoutMs = 8000): Promise<any> {
    if (!this.ws) throw new Error('CDP_NOT_CONNECTED');
    const id = this.msgId++;
    return new Promise<any>((resolve, reject) => {
      const timer = setTimeout(() => {
        this.ws?.off('message', handler);
        reject(new Error(`CDP_TIMEOUT: [${method}] id=${id} timed out after ${timeoutMs}ms`));
      }, timeoutMs);

      const handler = (raw: any) => {
        try {
          const msg = JSON.parse(raw.toString());
          if (msg.id === id) {
            clearTimeout(timer);
            this.ws?.off('message', handler);
            if (msg.error) {
              reject(new Error(`CDP Error [${method}]: ${JSON.stringify(msg.error)}`));
            } else {
              resolve(msg.result);
            }
          }
        } catch {
          // Ignore unrelated WebSocket messages
        }
      };
      this.ws!.on('message', handler);
      this.ws!.send(JSON.stringify({ id, method, params }));
    });
  }

  async evaluate<T = any>(expression: string, awaitPromise = false, timeoutMs = 30000): Promise<T> {
    const res = await this.send(
      'Runtime.evaluate',
      {
        expression,
        awaitPromise,
        returnByValue: true
      },
      timeoutMs
    );
    return res?.result?.value;
  }

  async navigate(url: string): Promise<void> {
    await this.send('Page.navigate', { url });
  }

  async createTab(url = 'about:blank'): Promise<string> {
    const res = await this.send('Target.createTarget', { url });
    if (!res?.targetId) throw new Error('CDP_CREATE_TAB_FAILED: missing targetId');
    return res.targetId;
  }

  async activateTab(targetId: string): Promise<void> {
    await this.send('Target.activateTarget', { targetId });
  }

  async closeTab(targetId: string): Promise<void> {
    await this.send('Target.closeTarget', { targetId });
  }

  async setWindowState(windowState: 'normal' | 'minimized' | 'maximized' | 'fullscreen'): Promise<void> {
    if (this.windowId === null) {
      const win = await this.send('Browser.getWindowForTarget', { targetId: this.targetId });
      if (!win?.windowId) throw new Error('CDP_WINDOW_FOR_TARGET_FAILED: missing windowId');
      this.windowId = win.windowId;
    }
    await this.send('Browser.setWindowBounds', {
      windowId: this.windowId,
      bounds: { windowState }
    });
  }

  async waitForCondition(expression: string, timeoutMs = 8000, pollIntervalMs = 50): Promise<void> {
    const start = performance.now();
    while (performance.now() - start < timeoutMs) {
      const ok = await this.evaluate<boolean>(expression);
      if (ok) return;
      await new Promise((r) => setTimeout(r, pollIntervalMs));
    }
    throw new Error(`TIMEOUT waiting for browser condition: ${expression}`);
  }

  public async closeAsync(): Promise<void> {
    try {
      if (this.ws && this.ws.readyState === WebSocket.OPEN) {
        await this.send('Browser.close', {}, 2000).catch(() => {});
      }
    } catch {}

    if (this.chrome.exitCode === null) {
      await Promise.race([
        new Promise<void>((resolve) => {
          this.chrome.once('exit', () => resolve());
        }),
        new Promise<void>((resolve) => setTimeout(resolve, 2000))
      ]);
    }

    const deadline = performance.now() + 1000;
    while (performance.now() < deadline) {
      try {
        await fetch(`http://127.0.0.1:${this.cdpPort}/json/version`);
        await new Promise((r) => setTimeout(r, 40));
      } catch {
        break;
      }
    }

    this.close();

    for (let i = 0; i < 5; i++) {
      try {
        this.tempHandle.cleanup();
        break;
      } catch {
        await new Promise((r) => setTimeout(r, 100));
      }
    }
  }

  close() {
    try {
      if (this.ws && this.ws.readyState === WebSocket.OPEN) {
        try {
          this.ws.send(JSON.stringify({ id: this.msgId++, method: 'Browser.close', params: {} }));
        } catch {}
      }
      this.ws?.close();
      if (this.chrome.exitCode === null) {
        if (process.platform === 'win32' && this.chrome.pid) {
          spawnSync('taskkill', ['/pid', String(this.chrome.pid), '/T', '/F'], { stdio: 'ignore', timeout: 3000 });
        } else {
          this.chrome.kill();
        }
      }
      if (process.platform === 'win32' && this.tempHandle.runId) {
        const needle = this.tempHandle.runId.replace(/'/g, "''");
        spawnSync(
          'powershell',
          [
            '-NoProfile',
            '-Command',
            `Get-CimInstance Win32_Process -Filter "Name='chrome.exe'" | Where-Object { $_.CommandLine -like '*${needle}*' } | ForEach-Object { Stop-Process -Id $_.ProcessId -Force -ErrorAction SilentlyContinue }`
          ],
          { stdio: 'ignore', timeout: 5000 }
        );
      }
    } catch {}
    for (let i = 0; i < 8; i++) {
      try {
        this.tempHandle.cleanup();
        break;
      } catch {
        if (i < 7) {
          Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 120);
        }
      }
    }
  }
}
