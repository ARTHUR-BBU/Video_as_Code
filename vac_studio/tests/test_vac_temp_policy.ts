import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync, spawnSync } from 'node:child_process';
import {
  createVacTempDir,
  IN_USE_MARKER_FILE,
  META_FILE,
  releaseVacTempDir,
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
  const tsxBin = path.resolve('node_modules', '.bin', process.platform === 'win32' ? 'tsx.cmd' : 'tsx');
  const cliPath = path.resolve('scripts', 'vac_temp_cli.ts');

  // 1. Default root resolves to D:\VacTemp on Windows and cleanup() deletes run dir
  const resolvedDefault = resolveVacTempRoot();
  if (process.platform === 'win32') {
    assert.equal(resolvedDefault, path.resolve('D:\\VacTemp'));
  }

  const handle = createVacTempDir('general', { label: 'policy-smoke' });
  assert.ok(handle.dir.startsWith(resolvedDefault), `Expected ${handle.dir} under ${resolvedDefault}`);
  assert.ok(fs.existsSync(path.join(handle.dir, META_FILE)), 'Missing .vac-meta.json ownership file');
  assert.ok(fs.existsSync(path.join(handle.dir, IN_USE_MARKER_FILE)), 'Missing .vac-in-use.json marker');
  handle.cleanup();
  assert.ok(!fs.existsSync(handle.dir), 'cleanup() did not remove run dir');
  console.log('[PASS] 1. Default D:\\VacTemp allocation + .vac-meta.json + try/finally cleanup');

  // Isolated sandbox root on D:\VacTemp\general\... for deterministic sweep & counterexample tests
  const sandboxHandle = createVacTempDir('general', { label: 'sweep-sandbox', skipSweep: true });
  try {
    const testRoot = path.join(sandboxHandle.dir, 'root');
    fs.mkdirSync(testRoot, { recursive: true });
    const now = Date.now();
    const age25h = new Date(now - 25 * 60 * 60 * 1000);
    const age48h = new Date(now - 48 * 60 * 60 * 1000);

    // 2. External CLI caller active-PID lease + cross-run release rejection
    const extAllocOut = execFileSync(
      tsxBin,
      [cliPath, 'alloc', '--root', testRoot, '--category', 'audit', '--label', 'ext-caller', '--owner-pid', String(process.pid), '--skip-sweep'],
      { encoding: 'utf-8', shell: process.platform === 'win32' }
    );
    const extAlloc = JSON.parse(extAllocOut.trim());
    assert.equal(extAlloc.ownerPid, process.pid);
    assert.ok(typeof extAlloc.ownerToken === 'string' && extAlloc.ownerToken.length >= 16);
    fs.utimesSync(extAlloc.dir, age25h, age25h);

    // 25h sweep must preserve directory because ownerPid (current process) is alive
    const extSweep = sweepVacTemp({ root: testRoot, nowMs: now + 25 * 60 * 60 * 1000 });
    assert.ok(fs.existsSync(extAlloc.dir), 'External caller active-PID dir must survive +25h sweep');
    assert.ok(extSweep.skippedProtected.includes(path.resolve(extAlloc.dir)));

    // Cross-run release WITHOUT matching ownerToken must fail and preserve directory
    const badRelease = spawnSync(tsxBin, [cliPath, 'release', '--root', testRoot, '--dir', extAlloc.dir], {
      encoding: 'utf-8',
      shell: process.platform === 'win32'
    });
    assert.notEqual(badRelease.status, 0, 'Cross-run release without ownerToken must fail');
    assert.ok(fs.existsSync(extAlloc.dir), 'Directory must remain after rejected cross-run release');

    // Authorized release WITH ownerToken succeeds
    execFileSync(
      tsxBin,
      [cliPath, 'release', '--root', testRoot, '--dir', extAlloc.dir, '--token', extAlloc.ownerToken],
      { encoding: 'utf-8', shell: process.platform === 'win32' }
    );
    assert.ok(!fs.existsSync(extAlloc.dir), 'Authorized CLI release with token must delete directory');
    console.log('[PASS] 2. External CLI caller active-PID lease + cross-run release rejection');

    // 3. Unmanaged directory protection (e.g. personal/pictures)
    const unmanagedDir = path.join(testRoot, 'personal', 'pictures');
    fs.mkdirSync(unmanagedDir, { recursive: true });
    const photoFile = path.join(unmanagedDir, 'photo.jpg');
    fs.writeFileSync(photoFile, 'keep-me', 'utf-8');
    fs.utimesSync(unmanagedDir, age48h, age48h);
    const unmanagedSweep = sweepVacTemp({ root: testRoot, nowMs: now });
    assert.ok(fs.existsSync(photoFile), 'Unmanaged directory personal/pictures must NEVER be deleted by sweep');
    assert.ok(unmanagedSweep.skippedUnmanaged.includes(path.resolve(unmanagedDir)));
    assert.throws(() => releaseVacTempDir(unmanagedDir, { root: testRoot }), /VAC_TEMP_UNMANAGED_DIR/);
    console.log('[PASS] 3. Unmanaged directory protection (personal/pictures preserved & release rejected)');

    // 4. Duplicate runId rejection
    const dupHandle = createVacTempDir('audit', { root: testRoot, runId: 'fixed-run-id', skipSweep: true });
    const sentinel = path.join(dupHandle.dir, 'keep.txt');
    fs.writeFileSync(sentinel, 'original', 'utf-8');
    assert.throws(
      () => createVacTempDir('audit', { root: testRoot, runId: 'fixed-run-id', skipSweep: true }),
      /VAC_TEMP_DUPLICATE_RUN_ID/
    );
    assert.equal(fs.readFileSync(sentinel, 'utf-8'), 'original');
    dupHandle.cleanup();
    console.log('[PASS] 4. Duplicate runId rejected without touching existing run');

    // 5. Git worktree unregistration via CLI release
    const repoDir = path.join(sandboxHandle.dir, 'sample-repo');
    fs.mkdirSync(repoDir, { recursive: true });
    execFileSync('git', ['init'], { cwd: repoDir, stdio: 'ignore' });
    execFileSync('git', ['config', 'user.email', 'test@example.com'], { cwd: repoDir, stdio: 'ignore' });
    execFileSync('git', ['config', 'user.name', 'Test'], { cwd: repoDir, stdio: 'ignore' });
    fs.writeFileSync(path.join(repoDir, 'README.md'), 'hi\n', 'utf-8');
    execFileSync('git', ['add', 'README.md'], { cwd: repoDir, stdio: 'ignore' });
    execFileSync('git', ['commit', '-m', 'init'], { cwd: repoDir, stdio: 'ignore' });

    const wtAuditAlloc = JSON.parse(
      execFileSync(
        tsxBin,
        [cliPath, 'alloc', '--root', testRoot, '--category', 'audit', '--label', 'wt-test', '--owner-pid', String(process.pid), '--skip-sweep'],
        { encoding: 'utf-8', shell: process.platform === 'win32' }
      ).trim()
    );
    const wtPath = path.join(wtAuditAlloc.dir, 'wt');
    execFileSync('git', ['-C', repoDir, 'worktree', 'add', '--detach', wtPath, 'HEAD'], { stdio: 'ignore' });
    assert.ok(fs.existsSync(path.join(wtPath, '.git')));
    execFileSync(
      tsxBin,
      [cliPath, 'release', '--root', testRoot, '--dir', wtAuditAlloc.dir, '--token', wtAuditAlloc.ownerToken],
      { encoding: 'utf-8', shell: process.platform === 'win32' }
    );
    assert.ok(!fs.existsSync(wtAuditAlloc.dir), 'Audit dir containing git worktree must be deleted');
    const wtList = execFileSync('git', ['-C', repoDir, 'worktree', 'list', '--porcelain'], { encoding: 'utf-8' });
    assert.ok(!wtList.includes(wtPath.replace(/\\/g, '/')) && !wtList.includes('wt-test'), 'Git worktree registration must be removed');
    console.log('[PASS] 5. Nested Git worktree unregistered cleanly before directory deletion');

    // 6. Dead-PID >24h reclamation + max 3 completed audits + quota cap warning
    const deadHandle = createVacTempDir('cdp', { root: testRoot, runId: 'dead-run', skipSweep: true });
    const deadMarkerPath = path.join(deadHandle.dir, IN_USE_MARKER_FILE);
    const deadMarker = JSON.parse(fs.readFileSync(deadMarkerPath, 'utf-8'));
    deadMarker.pid = 999999;
    deadMarker.startedAt = age25h.toISOString();
    fs.writeFileSync(deadMarkerPath, JSON.stringify(deadMarker, null, 2), 'utf-8');
    fs.utimesSync(deadHandle.dir, age25h, age25h);

    const auditDirs: string[] = [];
    for (let i = 1; i <= 5; i++) {
      const ah = createVacTempDir('audit', { root: testRoot, runId: `completed-${i}`, skipSweep: true });
      ah.markCompleted();
      fs.writeFileSync(path.join(ah.dir, 'log.txt'), `audit ${i}`.repeat(50), 'utf-8');
      const mtime = new Date(now - (120 - i * 10) * 60 * 1000);
      fs.utimesSync(ah.dir, mtime, mtime);
      auditDirs.push(ah.dir);
    }

    const sweepRes = sweepVacTemp({ root: testRoot, nowMs: now });
    assert.ok(!fs.existsSync(deadHandle.dir), 'Dead-PID >24h dir must be reclaimed');
    assert.ok(!fs.existsSync(auditDirs[0]) && !fs.existsSync(auditDirs[1]), 'Oldest 2 completed audits must be evicted');
    assert.ok(fs.existsSync(auditDirs[2]) && fs.existsSync(auditDirs[3]) && fs.existsSync(auditDirs[4]), 'Newest 3 completed audits must remain');
    assert.ok(sweepRes.deletedDirs.length >= 3);

    const liveHandle = createVacTempDir('cdp', { root: testRoot, runId: 'live-quota', skipSweep: true });
    fs.writeFileSync(path.join(liveHandle.dir, 'big.bin'), Buffer.alloc(2048, 7));
    const quotaRes = sweepVacTemp({ root: testRoot, nowMs: now, maxTotalBytes: 512 });
    assert.ok(fs.existsSync(liveHandle.dir), 'Live active handle must survive quota sweep');
    assert.equal(quotaRes.quotaExceeded, true, 'Quota sweep must report quotaExceeded when protected dirs exceed cap');
    liveHandle.cleanup();
    console.log('[PASS] 6. Dead-PID >24h sweep + 3 completed audits + quota over-cap warning');
  } finally {
    sandboxHandle.cleanup();
  }

  // 7. Live ChromeCdpHarness E2E: D:\VacTemp\cdp\ active -> closeAsync() -> port unreachable, 0 files left, 0 new C:\Temp vac-*
  const beforeSysTemp = listCSystemVacTemp();
  const harness = new ChromeCdpHarness(9245);
  const profileDir = harness.getUserDataDir();
  assert.ok(profileDir.startsWith(path.join(resolvedDefault, 'cdp')), `Profile dir ${profileDir} must be under D:\\VacTemp\\cdp`);
  try {
    await harness.connect(15000);
    await harness.navigate('about:blank');
    assert.ok(fs.existsSync(profileDir), 'Expected active Chrome profile dir on D:\\VacTemp\\cdp');
  } finally {
    await harness.closeAsync();
  }

  // Assert CDP endpoint closed, Chrome exited, profile dir completely removed, and 0 new C:\Temp entries
  let cdpReachable = true;
  try {
    await fetch('http://127.0.0.1:9245/json/version');
  } catch {
    cdpReachable = false;
  }
  assert.equal(cdpReachable, false, 'CDP port 9245 must be unreachable after closeAsync()');
  assert.notEqual(harness.chrome.exitCode, null, 'Chrome child process must have exited after closeAsync()');
  assert.ok(!fs.existsSync(profileDir), `Chrome profile dir ${profileDir} must be completely deleted after closeAsync()`);

  const afterSysTemp = listCSystemVacTemp();
  assert.deepEqual(afterSysTemp, beforeSysTemp, 'C:\\Users\\LENOVO\\AppData\\Local\\Temp must not gain any vac-* dir');
  console.log('[PASS] 7. Live ChromeCdpHarness: CDP closed, Chrome exited, profile 100% deleted, 0 new C:\\Temp vac-*');
}

main().catch((err) => {
  console.error('[TEST-VAC-TEMP-POLICY-FAILED]', err);
  process.exit(1);
});
