import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import {
  createVacTempDir,
  IN_USE_MARKER_FILE,
  resolveVacTempRoot,
  sweepVacTemp
} from '../src/utils/vacTemp.js';
import { ChromeCdpHarness } from './chrome_cdp_harness.js';

function listCSystemVacTemp(): string[] {
  const sysTemp = os.tmpdir();
  try {
    return fs
      .readdirSync(sysTemp)
      .filter((name) => /^(vac-cdp-|vac-m13-|vac-flag-|vac-ab-|vac-dxva-)/.test(name))
      .sort();
  } catch {
    return [];
  }
}

async function main(): Promise<void> {
  // 1. Default root resolves to D:\VacTemp on Windows and cleanup() deletes run dir
  const resolvedDefault = resolveVacTempRoot();
  if (process.platform === 'win32') {
    assert.equal(resolvedDefault, path.resolve('D:\\VacTemp'));
  }

  const handle = createVacTempDir('general', { label: 'policy-smoke' });
  assert.ok(handle.dir.startsWith(resolvedDefault), `Expected ${handle.dir} under ${resolvedDefault}`);
  assert.ok(fs.existsSync(path.join(handle.dir, IN_USE_MARKER_FILE)), 'Missing .vac-in-use.json marker');
  handle.cleanup();
  assert.ok(!fs.existsSync(handle.dir), 'cleanup() did not remove run dir');
  console.log('[PASS] 1. Default D:\\VacTemp allocation + try/finally cleanup');

  // Isolated sandbox root on D:\VacTemp\general\... for deterministic sweep policy tests
  const sandboxHandle = createVacTempDir('general', { label: 'sweep-sandbox', skipSweep: true });
  try {
    const testRoot = path.join(sandboxHandle.dir, 'root');
    fs.mkdirSync(testRoot, { recursive: true });
    const now = Date.now();
    const age25h = new Date(now - 25 * 60 * 60 * 1000);
    const age10m = new Date(now - 10 * 60 * 1000);

    // 2. Abnormal exit (dead PID + >24h) is reclaimed on next sweep
    const deadDir = path.join(testRoot, 'cdp', 'dead-run');
    fs.mkdirSync(deadDir, { recursive: true });
    fs.writeFileSync(
      path.join(deadDir, IN_USE_MARKER_FILE),
      JSON.stringify({ pid: 999999, startedAt: age25h.toISOString(), category: 'cdp', runId: 'dead-run' }),
      'utf-8'
    );
    fs.writeFileSync(path.join(deadDir, 'payload.bin'), Buffer.alloc(1024, 1));
    fs.utimesSync(deadDir, age25h, age25h);

    // 3a. Active PID (>24h mtime) is protected
    const liveDir = path.join(testRoot, 'cdp', 'live-run');
    fs.mkdirSync(liveDir, { recursive: true });
    fs.writeFileSync(
      path.join(liveDir, IN_USE_MARKER_FILE),
      JSON.stringify({ pid: process.pid, startedAt: age25h.toISOString(), category: 'cdp', runId: 'live-run' }),
      'utf-8'
    );
    fs.utimesSync(liveDir, age25h, age25h);

    // 3b. Recent (<30m) directory without marker is protected
    const recentDir = path.join(testRoot, 'cdp', 'recent-run');
    fs.mkdirSync(recentDir, { recursive: true });
    fs.writeFileSync(path.join(recentDir, 'payload.bin'), Buffer.alloc(512, 2));
    fs.utimesSync(recentDir, age10m, age10m);

    const sweep1 = sweepVacTemp({ root: testRoot, nowMs: now });
    assert.ok(!fs.existsSync(deadDir), 'Stale dead-PID >24h dir must be deleted');
    assert.ok(fs.existsSync(liveDir), 'Live-PID dir must be protected even if >24h');
    assert.ok(fs.existsSync(recentDir), '<30m recent dir must be protected');
    assert.ok(sweep1.deletedDirs.includes(path.resolve(deadDir)));
    console.log('[PASS] 2 & 3. Abnormal exit reclamation + active PID & 30m protection');

    // 4. Audit category keeps at most 3 newest completed directories (older than 30m, <24h)
    const auditDirs: string[] = [];
    for (let i = 1; i <= 5; i++) {
      const ad = path.join(testRoot, 'audit', `completed-${i}`);
      fs.mkdirSync(ad, { recursive: true });
      fs.writeFileSync(path.join(ad, 'log.txt'), `audit ${i}`.repeat(50), 'utf-8');
      const mtime = new Date(now - (120 - i * 10) * 60 * 1000); // 110m..70m ago
      fs.utimesSync(ad, mtime, mtime);
      auditDirs.push(ad);
    }
    sweepVacTemp({ root: testRoot, nowMs: now });
    assert.ok(!fs.existsSync(auditDirs[0]) && !fs.existsSync(auditDirs[1]), 'Oldest 2 completed audit dirs should be evicted');
    assert.ok(
      fs.existsSync(auditDirs[2]) && fs.existsSync(auditDirs[3]) && fs.existsSync(auditDirs[4]),
      'Newest 3 completed audit dirs should be retained'
    );
    console.log('[PASS] 4. Max 3 completed audit directories retained');

    // 5. Quota enforcement deletes oldest eligible dirs and reports quotaExceeded when protected dirs exceed cap
    fs.writeFileSync(path.join(liveDir, 'big.bin'), Buffer.alloc(2048, 3));
    const sweepQuota = sweepVacTemp({ root: testRoot, nowMs: now, maxTotalBytes: 1024 });
    assert.ok(!fs.existsSync(auditDirs[2]), 'Quota sweep should evict oldest eligible audit dir');
    assert.ok(fs.existsSync(liveDir), 'Quota sweep must still protect live PID dir');
    assert.equal(sweepQuota.quotaExceeded, true, 'Expected quotaExceeded=true when protected dirs exceed cap');
    console.log('[PASS] 5. Quota eviction + protected-only over-quota warning');
  } finally {
    sandboxHandle.cleanup();
  }

  // 6. CLI alloc + release roundtrip
  const tsxBin = path.resolve('node_modules', '.bin', process.platform === 'win32' ? 'tsx.cmd' : 'tsx');
  const cliPath = path.resolve('scripts', 'vac_temp_cli.ts');
  const allocOut = execFileSync(tsxBin, [cliPath, 'alloc', '--category', 'audit', '--label', 'cli-test'], {
    encoding: 'utf-8',
    shell: process.platform === 'win32'
  });
  const allocJson = JSON.parse(allocOut.trim());
  assert.ok(allocJson.dir.startsWith(resolvedDefault) && fs.existsSync(allocJson.dir));
  const releaseOut = execFileSync(tsxBin, [cliPath, 'release', '--dir', allocJson.dir], {
    encoding: 'utf-8',
    shell: process.platform === 'win32'
  });
  const releaseJson = JSON.parse(releaseOut.trim());
  assert.equal(releaseJson.deleted, true);
  assert.ok(!fs.existsSync(allocJson.dir));
  console.log('[PASS] 6. CLI alloc + release roundtrip on D:\\VacTemp');

  // 7. Live ChromeCdpHarness E2E: profile created under D:\VacTemp\cdp\, deleted on close(), 0 new vac-* in C:\Temp
  const beforeSysTemp = listCSystemVacTemp();
  const harness = new ChromeCdpHarness(9245);
  try {
    await harness.connect(15000);
    await harness.navigate('about:blank');
    const cdpParent = path.join(resolvedDefault, 'cdp');
    const activeProfiles = fs.readdirSync(cdpParent).filter((d) => d.includes('-chrome'));
    assert.ok(activeProfiles.length >= 1, 'Expected active Chrome profile under D:\\VacTemp\\cdp');
  } finally {
    harness.close();
  }
  const afterSysTemp = listCSystemVacTemp();
  assert.deepEqual(afterSysTemp, beforeSysTemp, 'C:\\Users\\LENOVO\\AppData\\Local\\Temp must not gain any vac-* dir');
  console.log('[PASS] 7. Live ChromeCdpHarness profile on D:\\VacTemp\\cdp\\, cleaned on close(), 0 new C:\\Temp vac-*');
}

main().catch((err) => {
  console.error('[TEST-VAC-TEMP-POLICY-FAILED]', err);
  process.exit(1);
});
