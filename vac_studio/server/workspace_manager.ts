/**
 * Video-as-Code Studio - Real Project Disk Workspace Manager (M6)
 * Standard: ISO/IEC/IEEE 29148:2018 | PRD v2.1.2
 *
 * Responsibilities:
 * 1. Manages real on-disk VAC Studio projects under a configurable `workspaceRoot`
 *    (default `vac_studio/workspace_projects`, overridable via `VAC_WORKSPACE_ROOT`).
 * 2. Enforces strict `realpath` boundary containment inside `workspaceRoot`
 *    (blocks `..` path traversal, absolute escapes, and symlink/junction escapes).
 * 3. Exposes JSON-RPC handlers (`project.list`, `project.open`, `project.create`,
 *    `project.readSource`, `project.writeSource`, `project.mutateSceneDuration`)
 *    backed by `server/ast_engine/parser.ts`, `guard.ts`, and `emitter.ts`.
 * 4. Guarantees atomic disk writes and syntax pre-validation so invalid TSX never
 *    corrupts on-disk source files.
 */

import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { Project, SyntaxKind, ts } from 'ts-morph';
import { parseAstToMotionIR, type ParseResult } from './ast_engine/parser.js';
import { attemptSceneMutation } from './ast_engine/guard.js';
import type { CodeOwnership, MotionIR, SceneTrackNode } from './ast_engine/motion_ir.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

export const DEFAULT_WORKSPACE_ROOT = path.resolve(__dirname, '../workspace_projects');
export const PROJECT_MANIFEST_FILE = 'project.json';
export const DEFAULT_ENTRY_FILE = 'src/Video.tsx';

export type WorkspaceEngine = 'remotion' | 'hyperframes' | 'motion2code' | (string & {});

export interface WorkspaceProjectManifest {
  id: string;
  name: string;
  fps: number;
  width: number;
  height: number;
  entryFile: string;
  engine?: WorkspaceEngine;
}

export interface WorkspaceProjectSummary {
  id: string;
  name: string;
  rootDir: string;
  entryFile: string;
  fps: number;
  width: number;
  height: number;
  engine: WorkspaceEngine;
}

export interface SyntaxDiagnostic {
  message: string;
  code: number;
  line: number;
  column: number;
  start: number;
  length: number;
}

export interface WorkspaceMotionIR extends MotionIR {
  rawNodeCount: number;
  scenes: SceneTrackNode[];
}

export interface SourceParseResult {
  motionIR: WorkspaceMotionIR;
  diagnostics: SyntaxDiagnostic[];
  rawNodeCount: number;
}

export interface WorkspaceManagerOptions {
  workspaceRoot?: string;
}

export interface ProjectListResult {
  ok: true;
  workspaceRoot: string;
  projects: WorkspaceProjectSummary[];
}

export interface ProjectOpenParams {
  projectId: string;
}

export interface ProjectOpenResult {
  ok: true;
  project: WorkspaceProjectSummary;
  sourceCode: string;
  motionIR: WorkspaceMotionIR;
}

export interface ProjectCreateParams {
  name: string;
  id?: string;
  fps?: number;
  width?: number;
  height?: number;
  engine?: WorkspaceEngine;
}

export interface ProjectCreateResult {
  ok: true;
  project: WorkspaceProjectSummary;
  sourceCode: string;
  motionIR: WorkspaceMotionIR;
}

export interface ProjectReadSourceParams {
  projectId: string;
}

export interface ProjectReadSourceResult {
  ok: true;
  filePath: string;
  sourceCode: string;
  motionIR: WorkspaceMotionIR;
}

export interface ProjectWriteSourceParams {
  projectId: string;
  sourceCode: string;
}

export interface ProjectWriteSourceSuccessResult {
  ok: true;
  filePath: string;
  sourceCode: string;
  motionIR: WorkspaceMotionIR;
}

export interface ProjectWriteSourceErrorResult {
  ok: false;
  error: 'SYNTAX_ERROR';
  diagnostics: SyntaxDiagnostic[];
}

export type ProjectWriteSourceResult =
  | ProjectWriteSourceSuccessResult
  | ProjectWriteSourceErrorResult;

export interface ProjectMutateSceneDurationParams {
  projectId: string;
  sceneId: string;
  newDurationFrames: number;
  /** Compatibility alias for callers using `newDurationInFrames`. */
  newDurationInFrames?: number;
}

export interface ProjectMutateSceneDurationSuccessResult {
  ok: true;
  sourceCode: string;
  motionIR: WorkspaceMotionIR;
}

export interface ProjectMutateSceneDurationBlockedResult {
  ok: false;
  blocked: true;
  code: 'ERR_OPAQUE_USER_CODE' | 'SCENE_NOT_FOUND' | 'GUARD_ERROR';
  reason: string;
}

export type ProjectMutateSceneDurationResult =
  | ProjectMutateSceneDurationSuccessResult
  | ProjectMutateSceneDurationBlockedResult;

export interface WorkspaceRpcHandlers {
  'project.list': (params?: Record<string, never>) => ProjectListResult;
  'project.open': (params: ProjectOpenParams) => ProjectOpenResult;
  'project.create': (params: ProjectCreateParams) => ProjectCreateResult;
  'project.readSource': (params: ProjectReadSourceParams) => ProjectReadSourceResult;
  'project.writeSource': (params: ProjectWriteSourceParams) => ProjectWriteSourceResult;
  'project.mutateSceneDuration': (
    params: ProjectMutateSceneDurationParams
  ) => Promise<ProjectMutateSceneDurationResult>;
}

export type WorkspaceRpcMethod = keyof WorkspaceRpcHandlers;

const WORKSPACE_METHODS = new Set<string>([
  'project.list',
  'project.open',
  'project.create',
  'project.readSource',
  'project.writeSource',
  'project.mutateSceneDuration',
]);

export function isWorkspaceMethod(method: string): method is WorkspaceRpcMethod {
  return WORKSPACE_METHODS.has(method);
}

function isWithinDirectory(candidatePath: string, rootPath: string): boolean {
  const resolvedRoot = path.resolve(rootPath);
  const resolvedCandidate = path.resolve(candidatePath);
  const rel = path.relative(resolvedRoot, resolvedCandidate);
  return rel !== '' && !rel.startsWith('..') && !path.isAbsolute(rel);
}

function isSameOrWithinDirectory(candidatePath: string, rootPath: string): boolean {
  const resolvedRoot = path.resolve(rootPath);
  const resolvedCandidate = path.resolve(candidatePath);
  const rel = path.relative(resolvedRoot, resolvedCandidate);
  return rel === '' || (!rel.startsWith('..') && !path.isAbsolute(rel));
}

function isSymlinkOrReparse(targetPath: string): boolean {
  try {
    return fs.lstatSync(targetPath).isSymbolicLink();
  } catch {
    return false;
  }
}

/**
 * Enforces strict realpath containment inside `rootPath` across every path segment.
 * Rejects `..` traversal, absolute escapes, and symlinks/junctions escaping root.
 */
function assertRealPathInsideRoot(targetPath: string, rootPath: string): string {
  const resolvedRoot = path.resolve(rootPath);
  if (isSymlinkOrReparse(resolvedRoot)) {
    throw new Error(`WORKSPACE_SYMLINK_REJECTED: root "${resolvedRoot}" is a symlink or junction`);
  }

  const resolvedTarget = path.resolve(targetPath);
  if (!isWithinDirectory(resolvedTarget, resolvedRoot)) {
    throw new Error(
      `WORKSPACE_PATH_TRAVERSAL_REJECTED: "${resolvedTarget}" escapes workspace root "${resolvedRoot}"`
    );
  }

  const realRoot = fs.existsSync(resolvedRoot) ? fs.realpathSync.native(resolvedRoot) : resolvedRoot;
  const rel = path.relative(resolvedRoot, resolvedTarget);
  const segments = rel.split(path.sep).filter(Boolean);

  let cursor = resolvedRoot;
  for (const seg of segments) {
    if (seg === '.' || seg === '..') {
      throw new Error(`WORKSPACE_PATH_TRAVERSAL_REJECTED: invalid path segment "${seg}"`);
    }
    cursor = path.join(cursor, seg);
    if (isSymlinkOrReparse(cursor)) {
      throw new Error(`WORKSPACE_SYMLINK_REJECTED: "${cursor}" is a symlink or junction`);
    }
    if (fs.existsSync(cursor)) {
      const realCursor = fs.realpathSync.native(cursor);
      if (!isWithinDirectory(realCursor, realRoot)) {
        throw new Error(
          `WORKSPACE_REALPATH_ESCAPE_REJECTED: "${cursor}" resolves to "${realCursor}" outside "${realRoot}"`
        );
      }
    }
  }

  return resolvedTarget;
}

function validateProjectId(projectId: unknown): string {
  if (typeof projectId !== 'string') {
    throw new Error('INVALID_PROJECT_ID: projectId must be a non-empty string');
  }
  const trimmed = projectId.trim();
  if (
    trimmed.length === 0 ||
    trimmed === '.' ||
    trimmed === '..' ||
    trimmed.includes('..') ||
    trimmed.includes('/') ||
    trimmed.includes('\\') ||
    trimmed.includes('\0') ||
    !/^[a-zA-Z0-9._-]+$/.test(trimmed)
  ) {
    throw new Error(`WORKSPACE_PATH_TRAVERSAL_REJECTED: invalid projectId "${projectId}"`);
  }
  return trimmed;
}

function sanitizeProjectIdFromName(name: string): string {
  const slug = name
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9_-]+/g, '_')
    .replace(/^_+|_+$/g, '');
  if (!slug || slug === '.' || slug === '..') {
    return `project_${Date.now()}`;
  }
  return slug;
}

function normalizeRelativeEntryFile(entryFile: string): string {
  const trimmed = entryFile.trim();
  if (
    trimmed.length === 0 ||
    trimmed.includes('\0') ||
    path.isAbsolute(trimmed) ||
    /^[a-zA-Z]:/.test(trimmed)
  ) {
    throw new Error(`WORKSPACE_PATH_TRAVERSAL_REJECTED: invalid entryFile "${entryFile}"`);
  }
  const normalized = trimmed.replace(/\\/g, '/');
  const parts = normalized.split('/').filter(Boolean);
  if (parts.length === 0 || parts.some((p) => p === '.' || p === '..')) {
    throw new Error(`WORKSPACE_PATH_TRAVERSAL_REJECTED: entryFile escapes project root "${entryFile}"`);
  }
  return parts.join('/');
}

function atomicWriteFileSync(targetPath: string, content: string): void {
  const dir = path.dirname(targetPath);
  fs.mkdirSync(dir, { recursive: true });
  const rand = crypto.randomBytes(6).toString('hex');
  const tmpPath = path.join(dir, `.${path.basename(targetPath)}.vac-tmp-${process.pid}-${rand}`);
  try {
    fs.writeFileSync(tmpPath, content, 'utf-8');
    fs.renameSync(tmpPath, targetPath);
  } catch (err) {
    try {
      if (fs.existsSync(tmpPath)) {
        fs.rmSync(tmpPath, { force: true });
      }
    } catch {
      // Best-effort cleanup of temp file
    }
    throw err;
  }
}

function buildWorkspaceMotionIR(
  parseResult: ParseResult,
  projectId: string,
  sourceFps?: number
): WorkspaceMotionIR {
  const totalDurationFrames = parseResult.scenes.reduce((acc, scene) => {
    const dur = scene.durationFrames > 0 ? scene.durationFrames : 180;
    return Math.max(acc, scene.startFrame + dur);
  }, 0);

  return {
    version: '2.1.0',
    meta: {
      projectId,
      fps: 60,
      ...(sourceFps !== undefined && sourceFps !== 60 ? { sourceFps } : {}),
      bpm: 120,
      totalDurationFrames: totalDurationFrames > 0 ? totalDurationFrames : 900,
    },
    designTokens: {
      groundColor: '#07080a',
      accentColor: '#d4af37',
      fontDisplay: 'Playfair Display, Songti SC, serif',
      fontMono: 'JetBrains Mono, SF Mono, monospace',
    },
    tracks: {
      scenes: parseResult.scenes,
      fragments: [],
      audioCues: [],
    },
    rawNodeCount: parseResult.rawNodeCount,
    scenes: parseResult.scenes,
  };
}

/**
 * Validates TypeScript/TSX syntax in-memory using `ts-morph` / TypeScript's
 * syntactic diagnostic pass (ignores module-resolution/type diagnostics so
 * standalone project files without local `node_modules` validate cleanly).
 */
export function validateTsxSyntax(
  sourceCode: string,
  filePath = 'src/Video.tsx'
): SyntaxDiagnostic[] {
  const virtualFileName = filePath.endsWith('.tsx') || filePath.endsWith('.ts')
    ? path.basename(filePath)
    : 'Video.tsx';

  const project = new Project({
    useInMemoryFileSystem: true,
    compilerOptions: {
      jsx: ts.JsxEmit.Preserve,
      strict: false,
      noEmit: true,
    },
  });

  const sourceFile = project.createSourceFile(virtualFileName, sourceCode, { overwrite: true });
  const syntacticDiagnostics = project
    .getProgram()
    .compilerObject.getSyntacticDiagnostics(sourceFile.compilerNode);

  return syntacticDiagnostics.map((diag) => {
    const start = diag.start ?? 0;
    const length = diag.length ?? 0;
    const pos = sourceFile.compilerNode.getLineAndCharacterOfPosition(start);
    return {
      message: ts.flattenDiagnosticMessageText(diag.messageText, '\n'),
      code: diag.code,
      line: pos.line + 1,
      column: pos.character + 1,
      start,
      length,
    };
  });
}

/**
 * Parses an in-memory TSX source string into a `WorkspaceMotionIR` and reports
 * any syntactic diagnostics (using the exact same Sequence AST semantics as
 * `server/ast_engine/parser.ts`).
 */
export function parseSourceToMotionIR(
  sourceCode: string,
  filePath = 'src/Video.tsx',
  projectId = 'vac_core',
  sourceFps?: number
): SourceParseResult {
  const virtualFileName = filePath.endsWith('.tsx') || filePath.endsWith('.ts')
    ? path.basename(filePath)
    : 'Video.tsx';

  const project = new Project({
    useInMemoryFileSystem: true,
    compilerOptions: {
      jsx: ts.JsxEmit.Preserve,
      strict: false,
      noEmit: true,
    },
  });

  const sourceFile = project.createSourceFile(virtualFileName, sourceCode, { overwrite: true });
  const syntacticDiagnostics = project
    .getProgram()
    .compilerObject.getSyntacticDiagnostics(sourceFile.compilerNode);

  const diagnostics: SyntaxDiagnostic[] = syntacticDiagnostics.map((diag) => {
    const start = diag.start ?? 0;
    const length = diag.length ?? 0;
    const pos = sourceFile.compilerNode.getLineAndCharacterOfPosition(start);
    return {
      message: ts.flattenDiagnosticMessageText(diag.messageText, '\n'),
      code: diag.code,
      line: pos.line + 1,
      column: pos.character + 1,
      start,
      length,
    };
  });

  const scenes: SceneTrackNode[] = [];
  const allElements = [
    ...sourceFile.getDescendantsOfKind(SyntaxKind.JsxOpeningElement),
    ...sourceFile.getDescendantsOfKind(SyntaxKind.JsxSelfClosingElement),
  ];

  for (const el of allElements) {
    const tagName = el.getTagNameNode().getText();
    if (tagName !== 'Sequence') continue;

    const nameAttr = el.getAttribute('name');
    const fromAttr = el.getAttribute('from');
    const durationAttr = el.getAttribute('durationInFrames');

    let sceneId = 'Unnamed_Sequence';
    if (nameAttr && 'getInitializer' in nameAttr) {
      const init = nameAttr.getInitializer();
      if (init) {
        sceneId = init.getText().replace(/['"]/g, '');
      }
    }

    let startFrame = 0;
    if (fromAttr && 'getInitializer' in fromAttr) {
      const init = fromAttr.getInitializer();
      if (init) {
        const text = init.getText().replace(/[{}]/g, '').trim();
        startFrame = parseInt(text, 10) || 0;
      }
    }

    let durationFrames = 0;
    let ownership: CodeOwnership = 'OPAQUE_USER_CODE';
    let isReadOnly = true;
    let lockReason: 'DYNAMIC_EXPRESSION' | undefined = undefined;

    if (durationAttr && 'getInitializer' in durationAttr) {
      const init = durationAttr.getInitializer();
      if (init) {
        const kind = init.getKind();
        if (kind === SyntaxKind.NumericLiteral) {
          durationFrames = parseInt(init.getText(), 10);
          ownership = 'MANAGED_DECLARATIVE';
          isReadOnly = false;
        } else if (kind === SyntaxKind.JsxExpression) {
          const expr = init.asKind(SyntaxKind.JsxExpression)?.getExpression();
          if (expr && expr.getKind() === SyntaxKind.NumericLiteral) {
            durationFrames = parseInt(expr.getText(), 10);
            ownership = 'MANAGED_DECLARATIVE';
            isReadOnly = false;
          } else {
            ownership = 'OPAQUE_USER_CODE';
            isReadOnly = true;
            lockReason = 'DYNAMIC_EXPRESSION';
            durationFrames = -1;
          }
        }
      }
    }

    scenes.push({
      id: sceneId,
      sourceFile: filePath,
      startFrame,
      durationFrames,
      ownership,
      isReadOnly,
      lockReason,
    });
  }

  const rawNodeCount = sourceFile.getDescendants().length;
  const motionIR = buildWorkspaceMotionIR({ scenes, rawNodeCount }, projectId, sourceFps);
  return { motionIR, diagnostics, rawNodeCount };
}

function buildScaffoldVideoTsx(projectName: string): string {
  const safeTitle = projectName.replace(/[`${}<>]/g, '');
  return `import React from 'react';
import { AbsoluteFill, Sequence } from 'remotion';

export const VideoComposition: React.FC = () => {
  return (
    <AbsoluteFill
      style={{
        backgroundColor: '#07080a',
        color: '#f5efe6',
        fontFamily: 'Playfair Display, sans-serif',
      }}
    >
      {/* @vac:managed */}
      <Sequence name="Scene1_Intro" from={0} durationInFrames={180}>
        <AbsoluteFill style={{ justifyContent: 'center', alignItems: 'center' }}>
          <h1 style={{ fontSize: 72, color: '#d4af37' }}>${safeTitle}</h1>
        </AbsoluteFill>
      </Sequence>

      {/* @vac:managed */}
      <Sequence name="Scene2_Main" from={180} durationInFrames={240}>
        <AbsoluteFill style={{ justifyContent: 'center', alignItems: 'center' }}>
          <p style={{ fontSize: 40, color: '#e5e7eb' }}>Managed Declarative Scene</p>
        </AbsoluteFill>
      </Sequence>

      {/* @vac:managed */}
      <Sequence name="Scene3_Outro" from={420} durationInFrames={180}>
        <AbsoluteFill style={{ justifyContent: 'center', alignItems: 'center' }}>
          <span style={{ fontSize: 32, color: '#9ca3af' }}>VAC Studio 60fps</span>
        </AbsoluteFill>
      </Sequence>
    </AbsoluteFill>
  );
};

export default VideoComposition;
`;
}

export class WorkspaceManager {
  public readonly workspaceRoot: string;

  constructor(options: WorkspaceManagerOptions = {}) {
    const envRoot = process.env.VAC_WORKSPACE_ROOT?.trim();
    const rawRoot = options.workspaceRoot?.trim() || envRoot || DEFAULT_WORKSPACE_ROOT;
    this.workspaceRoot = path.resolve(rawRoot);
    if (isSymlinkOrReparse(this.workspaceRoot)) {
      throw new Error(
        `WORKSPACE_SYMLINK_REJECTED: workspaceRoot "${this.workspaceRoot}" must not be a symlink or junction`
      );
    }
  }

  private resolveProjectDir(projectId: string): string {
    const safeId = validateProjectId(projectId);
    const candidate = path.resolve(this.workspaceRoot, safeId);
    return assertRealPathInsideRoot(candidate, this.workspaceRoot);
  }

  private resolveProjectEntryPath(projectDir: string, entryFile: string): string {
    const normalizedEntry = normalizeRelativeEntryFile(entryFile);
    const candidate = path.resolve(projectDir, normalizedEntry);
    assertRealPathInsideRoot(candidate, this.workspaceRoot);
    if (!isSameOrWithinDirectory(candidate, projectDir)) {
      throw new Error(
        `WORKSPACE_PATH_TRAVERSAL_REJECTED: entryFile "${entryFile}" escapes project directory`
      );
    }
    return assertRealPathInsideRoot(candidate, projectDir);
  }

  private readManifest(projectDir: string, fallbackId: string): WorkspaceProjectSummary {
    const manifestPath = assertRealPathInsideRoot(
      path.join(projectDir, PROJECT_MANIFEST_FILE),
      this.workspaceRoot
    );
    if (!fs.existsSync(manifestPath)) {
      throw new Error(`PROJECT_MANIFEST_NOT_FOUND: missing ${PROJECT_MANIFEST_FILE} in "${fallbackId}"`);
    }
    const raw = fs.readFileSync(manifestPath, 'utf-8');
    const parsed = JSON.parse(raw) as Partial<WorkspaceProjectManifest>;
    const id = typeof parsed.id === 'string' && parsed.id.trim() ? validateProjectId(parsed.id) : fallbackId;
    const name = typeof parsed.name === 'string' && parsed.name.trim() ? parsed.name.trim() : id;
    const fps = typeof parsed.fps === 'number' && Number.isFinite(parsed.fps) && parsed.fps > 0 ? parsed.fps : 60;
    const width =
      typeof parsed.width === 'number' && Number.isFinite(parsed.width) && parsed.width > 0 ? parsed.width : 1920;
    const height =
      typeof parsed.height === 'number' && Number.isFinite(parsed.height) && parsed.height > 0 ? parsed.height : 1080;
    const entryFile = normalizeRelativeEntryFile(
      typeof parsed.entryFile === 'string' && parsed.entryFile.trim() ? parsed.entryFile : DEFAULT_ENTRY_FILE
    );
    const engine: WorkspaceEngine =
      typeof parsed.engine === 'string' && parsed.engine.trim() ? parsed.engine.trim() : 'remotion';

    return {
      id,
      name,
      rootDir: projectDir,
      entryFile,
      fps,
      width,
      height,
      engine,
    };
  }

  public listProjects(): WorkspaceProjectSummary[] {
    if (!fs.existsSync(this.workspaceRoot)) {
      return [];
    }

    const dirents = fs.readdirSync(this.workspaceRoot, { withFileTypes: true });
    const projects: WorkspaceProjectSummary[] = [];

    for (const dirent of dirents) {
      if (!dirent.isDirectory() || dirent.isSymbolicLink()) continue;
      let projectDir: string;
      try {
        projectDir = this.resolveProjectDir(dirent.name);
      } catch {
        continue;
      }

      const manifestPath = path.join(projectDir, PROJECT_MANIFEST_FILE);
      if (!fs.existsSync(manifestPath) || isSymlinkOrReparse(manifestPath)) continue;

      try {
        projects.push(this.readManifest(projectDir, dirent.name));
      } catch {
        // Skip malformed project directories cleanly
      }
    }

    return projects.sort((a, b) => a.id.localeCompare(b.id));
  }

  public openProject(params: ProjectOpenParams): ProjectOpenResult {
    const projectDir = this.resolveProjectDir(params?.projectId);
    if (!fs.existsSync(projectDir)) {
      throw new Error(`PROJECT_NOT_FOUND: "${params?.projectId}"`);
    }

    const project = this.readManifest(projectDir, params.projectId);
    const entryPath = this.resolveProjectEntryPath(projectDir, project.entryFile);
    if (!fs.existsSync(entryPath)) {
      throw new Error(`PROJECT_ENTRY_NOT_FOUND: "${project.entryFile}" in "${project.id}"`);
    }

    const sourceCode = fs.readFileSync(entryPath, 'utf-8');
    const parseResult = parseAstToMotionIR(entryPath, project.id);
    const motionIR = buildWorkspaceMotionIR(parseResult, project.id, project.fps);

    return {
      ok: true,
      project,
      sourceCode,
      motionIR,
    };
  }

  public createProject(params: ProjectCreateParams): ProjectCreateResult {
    if (!params || typeof params.name !== 'string' || params.name.trim().length === 0) {
      throw new Error('INVALID_PARAMS: name must be a non-empty string');
    }

    const name = params.name.trim();
    const fps = params.fps ?? 60;
    const width = params.width ?? 1920;
    const height = params.height ?? 1080;
    const engine: WorkspaceEngine = params.engine ?? 'remotion';

    if (typeof fps !== 'number' || !Number.isFinite(fps) || fps <= 0) {
      throw new Error('INVALID_PARAMS: fps must be a positive number');
    }
    if (typeof width !== 'number' || !Number.isInteger(width) || width <= 0) {
      throw new Error('INVALID_PARAMS: width must be a positive integer');
    }
    if (typeof height !== 'number' || !Number.isInteger(height) || height <= 0) {
      throw new Error('INVALID_PARAMS: height must be a positive integer');
    }

    fs.mkdirSync(this.workspaceRoot, { recursive: true });

    let projectId = params.id ? validateProjectId(params.id) : sanitizeProjectIdFromName(name);
    let projectDir = this.resolveProjectDir(projectId);

    if (fs.existsSync(projectDir)) {
      if (params.id) {
        throw new Error(`PROJECT_ALREADY_EXISTS: "${projectId}"`);
      }
      let suffix = 2;
      while (fs.existsSync(this.resolveProjectDir(`${projectId}_${suffix}`))) {
        suffix += 1;
      }
      projectId = `${projectId}_${suffix}`;
      projectDir = this.resolveProjectDir(projectId);
    }

    const manifest: WorkspaceProjectManifest = {
      id: projectId,
      name,
      fps,
      width,
      height,
      entryFile: DEFAULT_ENTRY_FILE,
      engine,
    };

    const entryPath = this.resolveProjectEntryPath(projectDir, manifest.entryFile);
    const sourceCode = buildScaffoldVideoTsx(name);

    fs.mkdirSync(path.dirname(entryPath), { recursive: true });
    atomicWriteFileSync(
      assertRealPathInsideRoot(path.join(projectDir, PROJECT_MANIFEST_FILE), this.workspaceRoot),
      `${JSON.stringify(manifest, null, 2)}\n`
    );
    atomicWriteFileSync(entryPath, sourceCode);

    const project = this.readManifest(projectDir, projectId);
    const parseResult = parseAstToMotionIR(entryPath, project.id);
    const motionIR = buildWorkspaceMotionIR(parseResult, project.id, project.fps);

    return {
      ok: true,
      project,
      sourceCode,
      motionIR,
    };
  }

  public readSource(params: ProjectReadSourceParams): ProjectReadSourceResult {
    const projectDir = this.resolveProjectDir(params?.projectId);
    if (!fs.existsSync(projectDir)) {
      throw new Error(`PROJECT_NOT_FOUND: "${params?.projectId}"`);
    }

    const project = this.readManifest(projectDir, params.projectId);
    const entryPath = this.resolveProjectEntryPath(projectDir, project.entryFile);
    if (!fs.existsSync(entryPath)) {
      throw new Error(`PROJECT_ENTRY_NOT_FOUND: "${project.entryFile}" in "${project.id}"`);
    }

    const sourceCode = fs.readFileSync(entryPath, 'utf-8');
    const parseResult = parseAstToMotionIR(entryPath, project.id);
    const motionIR = buildWorkspaceMotionIR(parseResult, project.id, project.fps);

    return {
      ok: true,
      filePath: entryPath,
      sourceCode,
      motionIR,
    };
  }

  public writeSource(params: ProjectWriteSourceParams): ProjectWriteSourceResult {
    if (!params || typeof params.sourceCode !== 'string') {
      throw new Error('INVALID_PARAMS: sourceCode must be a string');
    }

    const projectDir = this.resolveProjectDir(params.projectId);
    if (!fs.existsSync(projectDir)) {
      throw new Error(`PROJECT_NOT_FOUND: "${params.projectId}"`);
    }

    const project = this.readManifest(projectDir, params.projectId);
    const entryPath = this.resolveProjectEntryPath(projectDir, project.entryFile);

    // Pre-validate syntax in-memory BEFORE touching disk
    const diagnostics = validateTsxSyntax(params.sourceCode, entryPath);
    if (diagnostics.length > 0) {
      return {
        ok: false,
        error: 'SYNTAX_ERROR',
        diagnostics,
      };
    }

    atomicWriteFileSync(entryPath, params.sourceCode);

    const parseResult = parseAstToMotionIR(entryPath, project.id);
    const motionIR = buildWorkspaceMotionIR(parseResult, project.id, project.fps);

    return {
      ok: true,
      filePath: entryPath,
      sourceCode: params.sourceCode,
      motionIR,
    };
  }

  public async mutateSceneDuration(
    params: ProjectMutateSceneDurationParams
  ): Promise<ProjectMutateSceneDurationResult> {
    if (!params || typeof params.sceneId !== 'string' || params.sceneId.trim().length === 0) {
      throw new Error('INVALID_PARAMS: sceneId must be a non-empty string');
    }

    const requestedDuration = params.newDurationFrames ?? params.newDurationInFrames;
    if (
      typeof requestedDuration !== 'number' ||
      !Number.isInteger(requestedDuration) ||
      requestedDuration <= 0
    ) {
      throw new Error('INVALID_PARAMS: newDurationFrames must be a strictly positive integer');
    }

    const projectDir = this.resolveProjectDir(params.projectId);
    if (!fs.existsSync(projectDir)) {
      throw new Error(`PROJECT_NOT_FOUND: "${params.projectId}"`);
    }

    const project = this.readManifest(projectDir, params.projectId);
    const entryPath = this.resolveProjectEntryPath(projectDir, project.entryFile);
    if (!fs.existsSync(entryPath)) {
      throw new Error(`PROJECT_ENTRY_NOT_FOUND: "${project.entryFile}" in "${project.id}"`);
    }

    // Run AST guard + CST emitter against a sibling temp file with the same extension
    // so that opaque blocks never touch the real file and valid mutations commit atomically.
    const ext = path.extname(entryPath) || '.tsx';
    const rand = crypto.randomBytes(6).toString('hex');
    const tmpPath = path.join(
      path.dirname(entryPath),
      `.${path.basename(entryPath, ext)}.vac-mutate-${process.pid}-${rand}${ext}`
    );

    try {
      const originalSource = fs.readFileSync(entryPath, 'utf-8');
      fs.writeFileSync(tmpPath, originalSource, 'utf-8');

      const guardResult = await attemptSceneMutation(tmpPath, params.sceneId, requestedDuration);

      if (!guardResult.success || guardResult.blocked) {
        if (guardResult.code === 'OPAQUE_USER_CODE_LOCKED') {
          return {
            ok: false,
            blocked: true,
            code: 'ERR_OPAQUE_USER_CODE',
            reason:
              guardResult.warningMessage ??
              `Scene '${params.sceneId}' is OPAQUE_USER_CODE and locked against GUI mutation`,
          };
        }
        if (guardResult.code === 'SCENE_NOT_FOUND') {
          return {
            ok: false,
            blocked: true,
            code: 'SCENE_NOT_FOUND',
            reason: guardResult.warningMessage ?? `Scene '${params.sceneId}' not found`,
          };
        }
        return {
          ok: false,
          blocked: true,
          code: 'GUARD_ERROR',
          reason: guardResult.warningMessage ?? 'AST mutation guard rejected update',
        };
      }

      // Atomically swap mutated TSX onto disk
      fs.renameSync(tmpPath, entryPath);

      const updatedSource = fs.readFileSync(entryPath, 'utf-8');
      const parseResult = parseAstToMotionIR(entryPath, project.id);
      const motionIR = buildWorkspaceMotionIR(parseResult, project.id, project.fps);

      return {
        ok: true,
        sourceCode: updatedSource,
        motionIR,
      };
    } finally {
      try {
        if (fs.existsSync(tmpPath)) {
          fs.rmSync(tmpPath, { force: true });
        }
      } catch {
        // Best-effort cleanup of temp file
      }
    }
  }
}

export function createWorkspaceHandlers(
  manager: WorkspaceManager = new WorkspaceManager()
): WorkspaceRpcHandlers {
  return {
    'project.list': () => ({
      ok: true,
      workspaceRoot: manager.workspaceRoot,
      projects: manager.listProjects(),
    }),
    'project.open': (params: ProjectOpenParams) => manager.openProject(params),
    'project.create': (params: ProjectCreateParams) => manager.createProject(params),
    'project.readSource': (params: ProjectReadSourceParams) => manager.readSource(params),
    'project.writeSource': (params: ProjectWriteSourceParams) => manager.writeSource(params),
    'project.mutateSceneDuration': (params: ProjectMutateSceneDurationParams) =>
      manager.mutateSceneDuration(params),
  };
}
