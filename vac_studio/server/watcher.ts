/**
 * Video-as-Code Studio - Project File Watcher (M4 Bidirectional AST Sync)
 * Standard: ISO/IEC/IEEE 29148:2018 | PRD v2.1.2 §3.3 & TC-AST-03
 *
 * Watches a project source file or directory via Node `fs.watch` with <=100ms
 * debounce so Code -> GUI MotionIR updates propagate well within the <=300ms
 * budget. Gracefully handles transient file locks and syntax errors without
 * crashing the daemon.
 */

import fs from 'node:fs';
import path from 'node:path';
import { parseAstToMotionIR, ParseResult } from './ast_engine/parser.js';
import { MotionIR } from './ast_engine/motion_ir.js';

export const MAX_WATCHER_DEBOUNCE_MS = 100;
export const DEFAULT_WATCHER_DEBOUNCE_MS = 50;
export const DEFAULT_WATCH_EXTENSIONS = ['.tsx', '.ts', '.jsx', '.js'] as const;

export interface WatcherMotionIR extends MotionIR {
  rawNodeCount: number;
}

export interface ProjectFileChangeEvent {
  filePath: string;
  motionIR: WatcherMotionIR | null;
  parseResult?: ParseResult | null;
  error: string | null;
  timestampMs: number;
}

export interface ProjectFileWatcherOptions {
  /** Target source file or project directory to watch. */
  targetPath: string;
  /** Callback invoked on debounced file change (suitable for WS `project.fileChanged` broadcast). */
  onChange: (event: ProjectFileChangeEvent) => void;
  /** Debounce window in milliseconds (default 50ms, capped at 100ms per PRD TC-AST-03). */
  debounceMs?: number;
  /** Optional project identifier embedded into emitted MotionIR metadata. */
  projectId?: string;
  /** Allowed file extensions when watching a directory (default: .tsx, .ts, .jsx, .js). */
  extensions?: readonly string[];
  /** Watch subdirectories recursively when targetPath is a directory (default: true). */
  recursive?: boolean;
  /** Automatically begin watching in constructor (default: true). */
  autoStart?: boolean;
}

function buildMotionIRFromParse(parseResult: ParseResult, projectId: string): WatcherMotionIR {
  const totalDurationFrames = parseResult.scenes.reduce((acc, scene) => {
    const dur = scene.durationFrames > 0 ? scene.durationFrames : 180;
    return Math.max(acc, scene.startFrame + dur);
  }, 0);

  return {
    version: '2.1.0',
    meta: {
      projectId,
      fps: 60,
      bpm: 120,
      totalDurationFrames: totalDurationFrames > 0 ? totalDurationFrames : 900
    },
    designTokens: {
      groundColor: '#07080a',
      accentColor: '#d4af37',
      fontDisplay: 'Playfair Display, Songti SC, serif',
      fontMono: 'JetBrains Mono, SF Mono, monospace'
    },
    tracks: {
      scenes: parseResult.scenes,
      fragments: [],
      audioCues: []
    },
    rawNodeCount: parseResult.rawNodeCount
  };
}

export class ProjectFileWatcher {
  private readonly targetPath: string;
  private readonly watchDir: string;
  private readonly targetFileName: string | null;
  private readonly isDirectoryMode: boolean;
  private readonly debounceMs: number;
  private readonly projectId: string;
  private readonly extensions: Set<string>;
  private readonly recursive: boolean;
  private readonly onChange: (event: ProjectFileChangeEvent) => void;

  private watcher: fs.FSWatcher | null = null;
  private debounceTimers = new Map<string, NodeJS.Timeout>();
  private closed = false;

  constructor(options: ProjectFileWatcherOptions) {
    this.targetPath = path.resolve(options.targetPath);
    this.onChange = options.onChange;
    this.projectId = options.projectId ?? 'vac_studio_core';
    this.recursive = options.recursive ?? true;

    const requestedDebounce = options.debounceMs ?? DEFAULT_WATCHER_DEBOUNCE_MS;
    this.debounceMs = Math.max(0, Math.min(MAX_WATCHER_DEBOUNCE_MS, requestedDebounce));

    const exts = options.extensions ?? DEFAULT_WATCH_EXTENSIONS;
    this.extensions = new Set(exts.map((ext) => (ext.startsWith('.') ? ext.toLowerCase() : `.${ext.toLowerCase()}`)));

    // Determine file vs directory mode cleanly (watch parent directory for single files
    // so atomic editor saves via rename on Windows remain reliably observed).
    let isDir = false;
    if (fs.existsSync(this.targetPath)) {
      isDir = fs.statSync(this.targetPath).isDirectory();
    } else {
      isDir = path.extname(this.targetPath) === '';
    }

    this.isDirectoryMode = isDir;
    this.watchDir = isDir ? this.targetPath : path.dirname(this.targetPath);
    this.targetFileName = isDir ? null : path.basename(this.targetPath);

    if (options.autoStart !== false) {
      this.start();
    }
  }

  public start(): void {
    if (this.closed || this.watcher) return;

    this.watcher = fs.watch(
      this.watchDir,
      {
        persistent: false,
        recursive: this.isDirectoryMode ? this.recursive : false
      },
      (_eventType, filename) => {
        if (this.closed) return;
        const resolved = this.resolveChangedFile(filename);
        if (!resolved) return;
        this.scheduleParse(resolved);
      }
    );

    this.watcher.on('error', (err: Error) => {
      if (this.closed) return;
      this.emitChange({
        filePath: this.targetPath,
        motionIR: null,
        parseResult: null,
        error: `FS_WATCH_ERROR: ${err.message}`,
        timestampMs: Date.now()
      });
    });
  }

  public isWatching(): boolean {
    return !this.closed && this.watcher !== null;
  }

  public getTargetPath(): string {
    return this.targetPath;
  }

  public getDebounceMs(): number {
    return this.debounceMs;
  }

  public close(): void {
    if (this.closed) return;
    this.closed = true;

    for (const timer of this.debounceTimers.values()) {
      clearTimeout(timer);
    }
    this.debounceTimers.clear();

    if (this.watcher) {
      try {
        this.watcher.close();
      } catch {
        // Ignore teardown errors
      }
      this.watcher = null;
    }
  }

  private resolveChangedFile(filename: string | Buffer | null): string | null {
    const rawName = filename ? filename.toString() : null;

    if (!this.isDirectoryMode) {
      if (!rawName) return this.targetPath;
      const base = path.basename(rawName);
      const matches =
        process.platform === 'win32'
          ? base.toLowerCase() === (this.targetFileName ?? '').toLowerCase()
          : base === this.targetFileName;
      return matches ? this.targetPath : null;
    }

    if (!rawName) return null;
    const normalized = rawName.replace(/\\/g, '/');
    if (normalized.includes('node_modules/') || normalized.startsWith('.git/') || normalized.includes('/.git/')) {
      return null;
    }

    const ext = path.extname(rawName).toLowerCase();
    if (!this.extensions.has(ext)) {
      return null;
    }

    return path.resolve(this.watchDir, rawName);
  }

  private scheduleParse(filePath: string): void {
    const key = process.platform === 'win32' ? filePath.toLowerCase() : filePath;
    const existing = this.debounceTimers.get(key);
    if (existing) {
      clearTimeout(existing);
    }

    const timer = setTimeout(() => {
      this.debounceTimers.delete(key);
      if (this.closed) return;
      this.parseAndEmit(filePath);
    }, this.debounceMs);

    this.debounceTimers.set(key, timer);
  }

  private parseAndEmit(filePath: string): void {
    const timestampMs = Date.now();

    if (!fs.existsSync(filePath)) {
      this.emitChange({
        filePath,
        motionIR: null,
        parseResult: null,
        error: `FILE_NOT_FOUND: ${filePath}`,
        timestampMs
      });
      return;
    }

    try {
      const parseResult = parseAstToMotionIR(filePath, this.projectId);
      const motionIR = buildMotionIRFromParse(parseResult, this.projectId);
      this.emitChange({
        filePath,
        motionIR,
        parseResult,
        error: null,
        timestampMs
      });
    } catch (err: unknown) {
      const message = err instanceof Error ? err.message : String(err);
      this.emitChange({
        filePath,
        motionIR: null,
        parseResult: null,
        error: `AST_PARSE_ERROR: ${message}`,
        timestampMs
      });
    }
  }

  private emitChange(event: ProjectFileChangeEvent): void {
    try {
      this.onChange(event);
    } catch {
      // Never allow downstream listener errors to crash the watcher loop
    }
  }
}

export function createProjectFileWatcher(options: ProjectFileWatcherOptions): ProjectFileWatcher {
  return new ProjectFileWatcher(options);
}
