import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { spawnSync } from 'node:child_process';

export const DEFAULT_WIN_TEMP_ROOT = 'D:\\VacTemp';
export const IN_USE_MARKER_FILE = '.vac-in-use.json';
export const META_FILE = '.vac-meta.json';
export const PROTECT_RECENT_MS = 30 * 60 * 1000;
export const MAX_AGE_MS = 24 * 60 * 60 * 1000;
export const MAX_COMPLETED_AUDITS = 3;
export const DEFAULT_MAX_TOTAL_BYTES = 5 * 1024 * 1024 * 1024; // 5 GB

export type VacTempCategory = 'cdp' | 'audit' | 'flag' | 'ab' | 'dxva' | 'general' | (string & {});

export interface VacMeta {
  managedBy: 'vac-temp';
  schemaVersion: 1;
  category: string;
  runId: string;
  ownerToken: string;
  createdAt: string;
}

export interface InUseMarker {
  pid: number;
  ownerToken: string;
  startedAt: string;
  category: string;
  runId: string;
  label?: string;
}

export interface VacTempDirHandle {
  dir: string;
  root: string;
  category: string;
  runId: string;
  ownerPid: number;
  ownerToken: string;
  cleanup: () => void;
  markCompleted: () => void;
}

export interface SweepOptions {
  root?: string;
  excludeDirs?: string[];
  protectRecentMs?: number;
  maxAgeMs?: number;
  maxCompletedAudits?: number;
  maxTotalBytes?: number;
  nowMs?: number;
}

export interface SweepResult {
  root: string;
  deletedDirs: string[];
  deletedBytes: number;
  skippedProtected: string[];
  skippedUnmanaged: string[];
  remainingBytes: number;
  quotaExceeded: boolean;
}

export interface CreateVacTempOptions {
  root?: string;
  label?: string;
  runId?: string;
  ownerPid?: number;
  skipSweep?: boolean;
  sweepOptions?: Omit<SweepOptions, 'root' | 'excludeDirs'>;
}

export interface ReleaseVacTempOptions {
  root?: string;
  ownerToken?: string;
}

let warnedFallback = false;

function sanitizeSegment(value: string): string {
  const cleaned = value.trim().replace(/[^a-zA-Z0-9._-]+/g, '-').replace(/^-+|-+$/g, '');
  if (!cleaned || cleaned === '.' || cleaned === '..') {
    throw new Error(`VAC_TEMP_INVALID_SEGMENT: "${value}"`);
  }
  return cleaned;
}

function isWithinRoot(candidatePath: string, rootPath: string): boolean {
  const resolvedRoot = path.resolve(rootPath);
  const resolvedCandidate = path.resolve(candidatePath);
  const rel = path.relative(resolvedRoot, resolvedCandidate);
  return rel !== '' && !rel.startsWith('..') && !path.isAbsolute(rel);
}

function isSymlinkOrReparse(targetPath: string): boolean {
  try {
    return fs.lstatSync(targetPath).isSymbolicLink();
  } catch {
    return false;
  }
}

function assertRealPathInsideRoot(targetPath: string, rootPath: string): void {
  const resolvedRoot = path.resolve(rootPath);
  if (isSymlinkOrReparse(resolvedRoot)) {
    throw new Error(`VAC_TEMP_SYMLINK_REJECTED: root "${resolvedRoot}" is a symlink or junction`);
  }
  const realRoot = fs.realpathSync.native(resolvedRoot);
  const resolvedTarget = path.resolve(targetPath);
  if (!isWithinRoot(resolvedTarget, resolvedRoot)) {
    throw new Error(`VAC_TEMP_PATH_OUTSIDE_ROOT: "${resolvedTarget}" is not inside "${resolvedRoot}"`);
  }
  const rel = path.relative(resolvedRoot, resolvedTarget);
  const segments = rel.split(path.sep).filter(Boolean);
  let cursor = resolvedRoot;
  for (const seg of segments) {
    cursor = path.join(cursor, seg);
    if (!fs.existsSync(cursor)) {
      if (isSymlinkOrReparse(cursor)) {
        throw new Error(`VAC_TEMP_SYMLINK_REJECTED: "${cursor}" is a symlink or junction`);
      }
      continue;
    }
    if (isSymlinkOrReparse(cursor)) {
      throw new Error(`VAC_TEMP_SYMLINK_REJECTED: "${cursor}" is a symlink or junction`);
    }
    const realCursor = fs.realpathSync.native(cursor);
    if (!isWithinRoot(realCursor, realRoot)) {
      throw new Error(`VAC_TEMP_REALPATH_ESCAPES_ROOT: "${cursor}" resolves to "${realCursor}" outside "${realRoot}"`);
    }
  }
}

function isPidAlive(pid: number): boolean {
  if (!Number.isInteger(pid) || pid <= 0) return false;
  try {
    process.kill(pid, 0);
    return true;
  } catch (err: any) {
    return err?.code === 'EPERM';
  }
}

function tryEnsureWritableDir(dirPath: string): boolean {
  try {
    fs.mkdirSync(dirPath, { recursive: true });
    if (isSymlinkOrReparse(dirPath)) return false;
    const probe = path.join(dirPath, `.vac-write-probe-${process.pid}-${Date.now()}`);
    fs.writeFileSync(probe, 'ok', 'utf-8');
    fs.rmSync(probe, { force: true });
    return true;
  } catch {
    return false;
  }
}

export function resolveVacTempRoot(explicitRoot?: string): string {
  const envRoot = process.env.VAC_TEMP_ROOT?.trim();
  const preferred =
    explicitRoot?.trim() || envRoot || (process.platform === 'win32' ? DEFAULT_WIN_TEMP_ROOT : path.join(os.tmpdir(), 'VacTemp'));
  const resolvedPreferred = path.resolve(preferred);

  if (tryEnsureWritableDir(resolvedPreferred)) {
    return resolvedPreferred;
  }

  const fallback = path.resolve(path.join(os.tmpdir(), 'VacTemp'));
  if (!warnedFallback) {
    warnedFallback = true;
    console.warn(`[VAC-TEMP] WARNING: Preferred root "${resolvedPreferred}" unavailable or not writable; falling back to "${fallback}".`);
  }
  fs.mkdirSync(fallback, { recursive: true });
  return fallback;
}

function computeDirSizeBytes(dirPath: string): number {
  let total = 0;
  try {
    const entries = fs.readdirSync(dirPath, { withFileTypes: true });
    for (const entry of entries) {
      const full = path.join(dirPath, entry.name);
      if (entry.isSymbolicLink()) continue;
      if (entry.isDirectory()) {
        total += computeDirSizeBytes(full);
      } else if (entry.isFile()) {
        try {
          total += fs.statSync(full).size;
        } catch {}
      }
    }
  } catch {}
  return total;
}

function readVacMeta(dirPath: string): VacMeta | null {
  try {
    const raw = fs.readFileSync(path.join(dirPath, META_FILE), 'utf-8');
    const parsed = JSON.parse(raw);
    if (
      parsed &&
      parsed.managedBy === 'vac-temp' &&
      parsed.schemaVersion === 1 &&
      typeof parsed.runId === 'string' &&
      typeof parsed.ownerToken === 'string'
    ) {
      return parsed as VacMeta;
    }
  } catch {}
  return null;
}

function readInUseMarker(dirPath: string): InUseMarker | null {
  try {
    const raw = fs.readFileSync(path.join(dirPath, IN_USE_MARKER_FILE), 'utf-8');
    const parsed = JSON.parse(raw);
    if (parsed && typeof parsed.pid === 'number') {
      return parsed as InUseMarker;
    }
  } catch {}
  return null;
}

function unregisterGitWorktreeAt(candidateDir: string): { ok: boolean; error?: string } {
  const gitFile = path.join(candidateDir, '.git');
  if (!fs.existsSync(gitFile)) {
    return { ok: true };
  }
  try {
    const st = fs.lstatSync(gitFile);
    if (!st.isFile()) return { ok: true };
    const content = fs.readFileSync(gitFile, 'utf-8');
    const match = content.match(/^gitdir:\s*(.+)$/m);
    if (!match) return { ok: true };
    const gitdirPath = path.resolve(candidateDir, match[1].trim());
    // Typical worktree gitdir is <commonGitDir>/worktrees/<name>
    const commonGitDir = path.resolve(gitdirPath, '..', '..');
    const rm = spawnSync('git', ['--git-dir', commonGitDir, 'worktree', 'remove', '--force', candidateDir], {
      encoding: 'utf-8',
      timeout: 10000
    });
    if (rm.error || rm.status !== 0) {
      const detail = (rm.stderr || rm.error?.message || `exit ${rm.status}`).trim();
      return { ok: false, error: `VAC_TEMP_GIT_WORKTREE_REMOVE_FAILED: ${detail}` };
    }
    spawnSync('git', ['--git-dir', commonGitDir, 'worktree', 'prune'], {
      stdio: 'ignore',
      timeout: 5000
    });
    return { ok: true };
  } catch (err: any) {
    return { ok: false, error: `VAC_TEMP_GIT_WORKTREE_REMOVE_FAILED: ${err?.message || String(err)}` };
  }
}

function unregisterNestedGitWorktrees(dirPath: string): { ok: boolean; error?: string } {
  const selfRes = unregisterGitWorktreeAt(dirPath);
  if (!selfRes.ok) return selfRes;
  try {
    const entries = fs.readdirSync(dirPath, { withFileTypes: true });
    for (const entry of entries) {
      if (!entry.isDirectory() || entry.isSymbolicLink() || entry.name === '.git') continue;
      const subRes = unregisterGitWorktreeAt(path.join(dirPath, entry.name));
      if (!subRes.ok) return subRes;
    }
  } catch {}
  return { ok: true };
}

function isProtectedRunDir(
  dirPath: string,
  nowMs: number,
  protectRecentMs: number,
  excludeSet: Set<string>
): { protected: boolean; mtimeMs: number; hasMarker: boolean } {
  const resolved = path.resolve(dirPath);
  if (excludeSet.has(resolved)) {
    return { protected: true, mtimeMs: nowMs, hasMarker: true };
  }
  if (isSymlinkOrReparse(resolved)) {
    return { protected: true, mtimeMs: nowMs, hasMarker: false };
  }
  let mtimeMs = nowMs;
  try {
    const st = fs.statSync(resolved);
    mtimeMs = st.mtimeMs;
  } catch {}

  const marker = readInUseMarker(resolved);
  if (marker && isPidAlive(marker.pid)) {
    return { protected: true, mtimeMs, hasMarker: true };
  }

  const markerTs = marker?.startedAt ? Date.parse(marker.startedAt) : NaN;
  const effectiveTs = Number.isFinite(markerTs) ? Math.max(mtimeMs, markerTs) : mtimeMs;
  if (nowMs - effectiveTs < protectRecentMs) {
    return { protected: true, mtimeMs, hasMarker: Boolean(marker) };
  }

  return { protected: false, mtimeMs, hasMarker: Boolean(marker) };
}

function safeRemoveDir(dirPath: string, rootPath: string): { deleted: boolean; error?: string } {
  const resolved = path.resolve(dirPath);
  try {
    assertRealPathInsideRoot(resolved, rootPath);
  } catch (err: any) {
    return { deleted: false, error: err?.message || `VAC_TEMP_UNSAFE_PATH: "${resolved}"` };
  }
  const unreg = unregisterNestedGitWorktrees(resolved);
  if (!unreg.ok) {
    return { deleted: false, error: unreg.error };
  }
  for (let attempt = 0; attempt < 3; attempt++) {
    try {
      fs.rmSync(resolved, { recursive: true, force: true });
      if (!fs.existsSync(resolved)) return { deleted: true };
    } catch {}
    if (attempt < 2) {
      Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 50);
    }
  }
  return {
    deleted: !fs.existsSync(resolved),
    error: fs.existsSync(resolved) ? `VAC_TEMP_REMOVE_FAILED: "${resolved}" still exists` : undefined
  };
}

function assertAuthorizedOwner(resolvedDir: string, options?: ReleaseVacTempOptions): void {
  const marker = readInUseMarker(resolvedDir);
  if (!marker || !isPidAlive(marker.pid)) {
    return;
  }
  const tokenMatches = Boolean(options?.ownerToken && options.ownerToken === marker.ownerToken);
  const sameProcessWithoutToken = !options?.ownerToken && marker.pid === process.pid;
  if (!tokenMatches && !sameProcessWithoutToken) {
    throw new Error(
      `VAC_TEMP_ACTIVE_OWNER_PROTECTED: "${resolvedDir}" is actively owned by PID ${marker.pid}`
    );
  }
}

function resolveManagedDirAndAssertOwnership(dirPath: string, options?: ReleaseVacTempOptions): { root: string; resolved: string } {
  const root = resolveVacTempRoot(options?.root);
  const resolved = path.resolve(dirPath);
  assertRealPathInsideRoot(resolved, root);
  const meta = readVacMeta(resolved);
  if (!meta) {
    throw new Error(`VAC_TEMP_UNMANAGED_DIR: "${resolved}" lacks valid ${META_FILE} ownership metadata`);
  }
  assertAuthorizedOwner(resolved, options);
  return { root, resolved };
}

export function markVacTempDirCompleted(dirPath: string, options?: ReleaseVacTempOptions | string): void {
  const normalized: ReleaseVacTempOptions = typeof options === 'string' ? { root: options } : (options ?? {});
  const { resolved } = resolveManagedDirAndAssertOwnership(dirPath, normalized);
  try {
    fs.rmSync(path.join(resolved, IN_USE_MARKER_FILE), { force: true });
  } catch {}
}

export function releaseVacTempDir(dirPath: string, options?: ReleaseVacTempOptions | string): boolean {
  const normalized: ReleaseVacTempOptions = typeof options === 'string' ? { root: options } : (options ?? {});
  const { root, resolved } = resolveManagedDirAndAssertOwnership(dirPath, normalized);
  const res = safeRemoveDir(resolved, root);
  if (!res.deleted) {
    throw new Error(res.error || `VAC_TEMP_RELEASE_INCOMPLETE: "${resolved}" still exists`);
  }
  return true;
}

export function sweepVacTemp(options: SweepOptions = {}): SweepResult {
  const root = resolveVacTempRoot(options.root);
  const nowMs = options.nowMs ?? Date.now();
  const protectRecentMs = options.protectRecentMs ?? PROTECT_RECENT_MS;
  const maxAgeMs = options.maxAgeMs ?? MAX_AGE_MS;
  const maxCompletedAudits = options.maxCompletedAudits ?? MAX_COMPLETED_AUDITS;
  const maxTotalBytes = options.maxTotalBytes ?? DEFAULT_MAX_TOTAL_BYTES;
  const excludeSet = new Set((options.excludeDirs ?? []).map((p) => path.resolve(p)));

  const deletedDirs: string[] = [];
  const skippedProtected: string[] = [];
  const skippedUnmanaged: string[] = [];
  let deletedBytes = 0;

  interface RunEntry {
    category: string;
    dir: string;
    mtimeMs: number;
    sizeBytes: number;
    protected: boolean;
    hasMarker: boolean;
  }

  const entries: RunEntry[] = [];
  let categoryDirs: fs.Dirent[] = [];
  try {
    categoryDirs = fs.readdirSync(root, { withFileTypes: true });
  } catch {
    return { root, deletedDirs, deletedBytes, skippedProtected, skippedUnmanaged, remainingBytes: 0, quotaExceeded: false };
  }

  for (const catDirent of categoryDirs) {
    if (!catDirent.isDirectory() || catDirent.isSymbolicLink()) continue;
    const catPath = path.join(root, catDirent.name);
    try {
      assertRealPathInsideRoot(catPath, root);
    } catch {
      skippedUnmanaged.push(path.resolve(catPath));
      continue;
    }
    let runDirents: fs.Dirent[] = [];
    try {
      runDirents = fs.readdirSync(catPath, { withFileTypes: true });
    } catch {
      continue;
    }
    for (const runDirent of runDirents) {
      if (!runDirent.isDirectory() || runDirent.isSymbolicLink()) continue;
      const runPath = path.resolve(path.join(catPath, runDirent.name));
      try {
        assertRealPathInsideRoot(runPath, root);
      } catch {
        skippedUnmanaged.push(runPath);
        continue;
      }
      const meta = readVacMeta(runPath);
      if (!meta) {
        skippedUnmanaged.push(runPath);
        continue;
      }
      const prot = isProtectedRunDir(runPath, nowMs, protectRecentMs, excludeSet);
      const sizeBytes = computeDirSizeBytes(runPath);
      if (prot.protected) {
        skippedProtected.push(runPath);
      }
      entries.push({
        category: catDirent.name,
        dir: runPath,
        mtimeMs: prot.mtimeMs,
        sizeBytes,
        protected: prot.protected,
        hasMarker: prot.hasMarker
      });
    }
  }

  const removeEntry = (entry: RunEntry): boolean => {
    const res = safeRemoveDir(entry.dir, root);
    if (res.deleted) {
      deletedDirs.push(entry.dir);
      deletedBytes += entry.sizeBytes;
      return true;
    }
    return false;
  };

  const remaining: RunEntry[] = [];
  for (const entry of entries) {
    if (!entry.protected && nowMs - entry.mtimeMs > maxAgeMs) {
      if (!removeEntry(entry)) remaining.push(entry);
    } else {
      remaining.push(entry);
    }
  }

  const eligibleAudits = remaining
    .filter((e) => e.category === 'audit' && !e.protected && !e.hasMarker)
    .sort((a, b) => b.mtimeMs - a.mtimeMs);
  if (eligibleAudits.length > maxCompletedAudits) {
    const toEvict = new Set(eligibleAudits.slice(maxCompletedAudits).map((e) => e.dir));
    for (let i = remaining.length - 1; i >= 0; i--) {
      if (toEvict.has(remaining[i].dir) && removeEntry(remaining[i])) {
        remaining.splice(i, 1);
      }
    }
  }

  let remainingBytes = remaining.reduce((acc, e) => acc + e.sizeBytes, 0);
  if (remainingBytes > maxTotalBytes) {
    const evictOrder = remaining.filter((e) => !e.protected).sort((a, b) => a.mtimeMs - b.mtimeMs);
    for (const candidate of evictOrder) {
      if (remainingBytes <= maxTotalBytes) break;
      if (removeEntry(candidate)) {
        remainingBytes -= candidate.sizeBytes;
      }
    }
  }

  const quotaExceeded = remainingBytes > maxTotalBytes;
  if (quotaExceeded) {
    console.warn(
      `[VAC-TEMP-QUOTA-WARNING] "${root}" still uses ${(remainingBytes / (1024 * 1024)).toFixed(2)} MB ` +
        `(cap ${(maxTotalBytes / (1024 * 1024)).toFixed(2)} MB) because remaining directories are protected/active.`
    );
  }

  return {
    root,
    deletedDirs,
    deletedBytes,
    skippedProtected,
    skippedUnmanaged,
    remainingBytes,
    quotaExceeded
  };
}

export function createVacTempDir(category: VacTempCategory, options: CreateVacTempOptions = {}): VacTempDirHandle {
  const root = resolveVacTempRoot(options.root);
  const safeCat = sanitizeSegment(category);
  const labelPart = options.label ? `-${sanitizeSegment(options.label)}` : '';
  const tsPart = new Date().toISOString().replace(/[:.]/g, '-');
  const randPart = crypto.randomBytes(3).toString('hex');
  const ownerPid =
    typeof options.ownerPid === 'number' && Number.isInteger(options.ownerPid) && options.ownerPid > 0
      ? options.ownerPid
      : process.pid;
  if (!isPidAlive(ownerPid)) {
    throw new Error(`VAC_TEMP_DEAD_OWNER_PID: ownerPid ${ownerPid} is not alive`);
  }
  const runId = options.runId ? sanitizeSegment(options.runId) : `${tsPart}-p${ownerPid}-${randPart}${labelPart}`;
  const ownerToken = crypto.randomBytes(12).toString('hex');

  if (!options.skipSweep) {
    sweepVacTemp({
      root,
      ...(options.sweepOptions ?? {})
    });
  }

  const catDir = path.join(root, safeCat);
  if (fs.existsSync(catDir)) {
    assertRealPathInsideRoot(catDir, root);
  }
  fs.mkdirSync(catDir, { recursive: true });
  assertRealPathInsideRoot(catDir, root);
  const dir = path.resolve(path.join(catDir, runId));
  try {
    // Non-recursive mkdir enforces uniqueness and rejects duplicate runId collisions
    fs.mkdirSync(dir);
  } catch (err: any) {
    if (err?.code === 'EEXIST') {
      throw new Error(`VAC_TEMP_DUPLICATE_RUN_ID: "${dir}" already exists`);
    }
    throw err;
  }
  assertRealPathInsideRoot(dir, root);

  const meta: VacMeta = {
    managedBy: 'vac-temp',
    schemaVersion: 1,
    category: safeCat,
    runId,
    ownerToken,
    createdAt: new Date().toISOString()
  };
  fs.writeFileSync(path.join(dir, META_FILE), JSON.stringify(meta, null, 2), 'utf-8');

  const marker: InUseMarker = {
    pid: ownerPid,
    ownerToken,
    startedAt: new Date().toISOString(),
    category: safeCat,
    runId,
    label: options.label
  };
  fs.writeFileSync(path.join(dir, IN_USE_MARKER_FILE), JSON.stringify(marker, null, 2), 'utf-8');

  let cleaned = false;
  return {
    dir,
    root,
    category: safeCat,
    runId,
    ownerPid,
    ownerToken,
    markCompleted: () => {
      markVacTempDirCompleted(dir, { root, ownerToken });
    },
    cleanup: () => {
      if (cleaned) return;
      releaseVacTempDir(dir, { root, ownerToken });
      cleaned = true;
    }
  };
}
