import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { WebSocketServer, WebSocket } from 'ws';
import { probeAndBindPort } from './port_prober.js';
import { attemptSceneMutation } from './ast_engine/guard.js';
import { parseAstToMotionIR } from './ast_engine/parser.js';
import { loadCatalogIndex, searchCatalog, loadCatalogAndDryRun } from './template_armory/loader.js';
import { parseMp4VideoIndex, Mp4VideoIndex } from './media/mp4Demuxer.js';
import { createRenderPipelineHandlers, isRenderPipelineMethod } from './render_pipeline.js';
import { createProjectFileWatcher, ProjectFileWatcher, ProjectFileChangeEvent } from './watcher.js';
import {
  WorkspaceManager,
  createWorkspaceHandlers,
  isWorkspaceMethod,
  type WorkspaceRpcHandlers
} from './workspace_manager.js';
import {
  createAiDirectorHandlers,
  isAiDirectorMethod,
  type AiDirectorRpcHandlers
} from './ai_director.js';
import {
  createRenderJobRunner,
  SAFE_JOB_ID_REGEX,
  type RenderJobProgressEvent,
  type RenderJobRunner
} from './render_job_runner.js';

export interface VacDaemonConfig {
  startPort?: number;
  endPort?: number;
  host?: string;
  watchProjectPath?: string;
  workspaceRoot?: string;
  exportRoot?: string;
}

export class VacStudioDaemon {
  public port = 0;
  public server: http.Server | null = null;
  public wss: WebSocketServer | null = null;
  public runtimePath = '';
  private wsClients = new Set<WebSocket>();
  private heartbeatInterval: NodeJS.Timeout | null = null;
  private mp4IndexCache = new Map<string, Mp4VideoIndex>();
  private renderHandlers = createRenderPipelineHandlers();
  private workspaceManager: WorkspaceManager | null = null;
  private workspaceHandlers: WorkspaceRpcHandlers | null = null;
  private aiDirectorHandlers: AiDirectorRpcHandlers = createAiDirectorHandlers();
  private renderJobRunner: RenderJobRunner | null = null;
  private fileWatcher: ProjectFileWatcher | null = null;
  private watchedProjectPath: string | null = null;

  private getRenderJobRunner(explicitExportRoot?: string): RenderJobRunner {
    if (!this.renderJobRunner) {
      this.renderJobRunner = createRenderJobRunner({
        exportRoot: explicitExportRoot ?? (process.env.VAC_EXPORT_ROOT || undefined),
        onProgress: (ev: RenderJobProgressEvent) => {
          this.broadcastNotification('render.progress', {
            ...ev,
            artifactUrl: `/api/exports/${ev.jobId}`
          });
        }
      });
    }
    return this.renderJobRunner;
  }

  private getWorkspaceHandlers(): WorkspaceRpcHandlers {
    if (!this.workspaceHandlers) {
      this.workspaceManager = new WorkspaceManager({
        workspaceRoot: process.env.VAC_WORKSPACE_ROOT || undefined
      });
      this.workspaceHandlers = createWorkspaceHandlers(this.workspaceManager);
    }
    return this.workspaceHandlers;
  }

  async start(config: VacDaemonConfig = {}) {
    const startPort = config.startPort ?? 9720;
    const endPort = config.endPort ?? 9740;
    const host = config.host ?? '127.0.0.1';

    // Initialize M6 WorkspaceManager with explicit config or VAC_WORKSPACE_ROOT override
    this.workspaceManager = new WorkspaceManager({
      workspaceRoot: config.workspaceRoot ?? (process.env.VAC_WORKSPACE_ROOT || undefined)
    });
    this.workspaceHandlers = createWorkspaceHandlers(this.workspaceManager);

    // Initialize M7 RenderJobRunner with explicit config or VAC_EXPORT_ROOT override
    if (this.renderJobRunner) {
      this.renderJobRunner.shutdown();
      this.renderJobRunner = null;
    }
    this.getRenderJobRunner(config.exportRoot ?? (process.env.VAC_EXPORT_ROOT || undefined));

    // 1. Probe & Bind Port with Collision Detection (PRD §4.1)
    const probeResult = await probeAndBindPort(startPort, endPort, host, (req, res) => {
      this.handleHttpRequest(req, res);
    });

    this.server = probeResult.server;
    this.port = probeResult.port;
    this.runtimePath = probeResult.runtimePath;

    // 2. Attach WebSocket Server for RFC-VAC-WSS-01 JSON-RPC
    this.wss = new WebSocketServer({ server: this.server, path: '/rpc' });
    this.wss.on('connection', (ws: WebSocket, req: http.IncomingMessage) => {
      this.handleWsConnection(ws, req);
    });

    // 2b. Optional M4 Project File Watcher (env VAC_WATCH_PROJECT_PATH or config)
    const initialWatchPath = config.watchProjectPath ?? process.env.VAC_WATCH_PROJECT_PATH;
    if (initialWatchPath && initialWatchPath.trim().length > 0) {
      try {
        this.startProjectWatcher(initialWatchPath.trim());
      } catch (err: any) {
        console.warn(`[VAC-WATCHER] Failed to watch ${initialWatchPath}: ${err?.message ?? err}`);
      }
    }

    // 3. Heartbeat Monitor
    this.heartbeatInterval = setInterval(() => {
      for (const client of this.wsClients) {
        if (client.readyState === WebSocket.OPEN) {
          client.ping();
        }
      }
    }, 30000);

    // 4. Clean exit handling
    const cleanExit = () => {
      this.stop();
      process.exit(0);
    };
    process.once('SIGINT', cleanExit);
    process.once('SIGTERM', cleanExit);

    return {
      port: this.port,
      runtimePath: this.runtimePath,
      errorLog: probeResult.errorLog,
      elapsedMs: probeResult.elapsedMs
    };
  }

  public startProjectWatcher(targetPath: string, debounceMs?: number): string {
    if (this.fileWatcher) {
      this.fileWatcher.close();
      this.fileWatcher = null;
      this.watchedProjectPath = null;
    }

    this.fileWatcher = createProjectFileWatcher({
      targetPath,
      debounceMs,
      onChange: (event: ProjectFileChangeEvent) => {
        this.broadcastNotification('project.fileChanged', event);
      }
    });
    this.watchedProjectPath = this.fileWatcher.getTargetPath();
    return this.watchedProjectPath;
  }

  private broadcastNotification(method: string, params: unknown): void {
    const payload = JSON.stringify({
      jsonrpc: '2.0',
      method,
      params
    });
    for (const client of this.wsClients) {
      if (client.readyState === WebSocket.OPEN) {
        try {
          client.send(payload);
        } catch {
          // Ignore broken client sockets during broadcast
        }
      }
    }
  }

  stop() {
    if (this.renderJobRunner) {
      this.renderJobRunner.shutdown();
      this.renderJobRunner = null;
    }

    if (this.fileWatcher) {
      this.fileWatcher.close();
      this.fileWatcher = null;
      this.watchedProjectPath = null;
    }

    if (this.heartbeatInterval) {
      clearInterval(this.heartbeatInterval);
      this.heartbeatInterval = null;
    }

    for (const client of this.wsClients) {
      client.close(1000, 'DAEMON_SHUTDOWN');
    }
    this.wsClients.clear();

    if (this.wss) {
      this.wss.close();
      this.wss = null;
    }

    if (this.server) {
      this.server.close();
      this.server = null;
    }

    if (this.runtimePath && fs.existsSync(this.runtimePath)) {
      try {
        fs.unlinkSync(this.runtimePath);
        console.log(`[VAC-DAEMON] Cleaned lockfile: ${this.runtimePath}`);
      } catch {
        // Ignored during shutdown
      }
    }
  }

  private handleHttpRequest(req: http.IncomingMessage, res: http.ServerResponse) {
    // Universal CORS headers
    res.setHeader('Access-Control-Allow-Origin', '*');
    res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
    res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization, X-Requested-With');
    res.setHeader('Content-Type', 'application/json');

    if (req.method === 'OPTIONS') {
      res.statusCode = 204;
      res.end();
      return;
    }

    const url = new URL(req.url ?? '/', `http://${req.headers.host ?? 'localhost'}`);

    // Endpoint 1: Handshake Probe (PRD §4.2 Contract)
    if (url.pathname === '/api/handshake') {
      res.statusCode = 200;
      res.end(
        JSON.stringify({
          service: 'vac-studio-daemon',
          status: 'READY',
          version: '1.0.0',
          port: this.port,
          pid: process.pid,
          protocol: 'RFC-VAC-WSS-01',
          uptime: process.uptime(),
          timestamp: Date.now()
        })
      );
      return;
    }

    // Endpoint 2: System Status
    if (url.pathname === '/api/status') {
      res.statusCode = 200;
      res.end(
        JSON.stringify({
          service: 'vac-studio-daemon',
          status: 'HEALTHY',
          port: this.port,
          pid: process.pid,
          uptime: process.uptime(),
          activeWsConnections: this.wsClients.size,
          workspace: process.cwd()
        })
      );
      return;
    }

    // Endpoint 3: Project Metadata
    if (url.pathname === '/api/project/metadata') {
      res.statusCode = 200;
      res.end(
        JSON.stringify({
          projectId: 'vac_studio_core',
          name: 'Video-as-Code Studio Engine',
          version: '1.0.0',
          canvas: {
            width: 1920,
            height: 1080,
            fps: 60,
            durationInFrames: 900,
            colorSpace: 'bt709'
          },
          clock: {
            masterType: 'web-audio-hardware-crystal',
            bpm: 120,
            pace: 'calm'
          },
          status: 'LOADED'
        })
      );
      return;
    }

    // Endpoint 4: 287-Template Armory Search (PRD §1.1 & TC-TPL-01)
    if (url.pathname === '/api/templates') {
      try {
        const q = url.searchParams.get('q') ?? '';
        const limitParam = url.searchParams.get('limit');
        let limit = 30;
        if (limitParam !== null) {
          const parsedLimit = Number(limitParam);
          if (!Number.isInteger(parsedLimit) || parsedLimit <= 0 || parsedLimit > 200) {
            res.statusCode = 400;
            res.end(JSON.stringify({ error: 'INVALID_PARAMS', message: 'limit must be an integer between 1 and 200' }));
            return;
          }
          limit = parsedLimit;
        }
        const catalogPath = this.resolveCatalogPath();
        const catalog = loadCatalogIndex(catalogPath);
        const matches = searchCatalog(catalog, q, limit);
        res.statusCode = 200;
        res.end(JSON.stringify({ total: catalog.length, count: matches.length, matches }));
      } catch (err: any) {
        res.statusCode = 500;
        res.end(JSON.stringify({ error: 'TEMPLATE_CATALOG_ERROR', message: err.message }));
      }
      return;
    }

    // Endpoint 5: Canonical Real MP4 Sync Assets with HTTP Range Support (TC-SYNC-02 / TC-SYNC-03)
    if (req.method === 'GET' && url.pathname.startsWith('/api/media/sync-assets/')) {
      const filename = url.pathname.slice('/api/media/sync-assets/'.length);
      const allowedAssets = new Set([
        'sync_test_1080p60_15s.mp4',
        'sync_test_complex_gop24_24fps_15s.mp4',
        'sync_test_broadcast_gop6_30fps_15s.mp4'
      ]);
      if (!allowedAssets.has(filename)) {
        res.statusCode = 404;
        res.end(JSON.stringify({ error: 'MEDIA_NOT_FOUND', filename }));
        return;
      }

      const filePath = this.resolveSyncAssetPath(filename);
      if (!fs.existsSync(filePath)) {
        res.statusCode = 404;
        res.end(JSON.stringify({ error: 'MEDIA_FILE_MISSING', filename }));
        return;
      }

      const stat = fs.statSync(filePath);
      const fileSize = stat.size;
      const rangeHeader = req.headers.range;
      res.setHeader('Content-Type', 'video/mp4');
      res.setHeader('Accept-Ranges', 'bytes');
      res.setHeader('Cache-Control', 'no-store');

      if (rangeHeader) {
        const match = /^bytes=(\d*)-(\d*)$/.exec(rangeHeader.trim());
        if (!match) {
          res.statusCode = 416;
          res.setHeader('Content-Range', `bytes */${fileSize}`);
          res.end();
          return;
        }
        const start = match[1] ? parseInt(match[1], 10) : 0;
        const end = match[2] ? Math.min(parseInt(match[2], 10), fileSize - 1) : fileSize - 1;
        if (start >= fileSize || start > end) {
          res.statusCode = 416;
          res.setHeader('Content-Range', `bytes */${fileSize}`);
          res.end();
          return;
        }
        res.statusCode = 206;
        res.setHeader('Content-Range', `bytes ${start}-${end}/${fileSize}`);
        res.setHeader('Content-Length', String(end - start + 1));
        fs.createReadStream(filePath, { start, end }).pipe(res);
      } else {
        res.statusCode = 200;
        res.setHeader('Content-Length', String(fileSize));
        fs.createReadStream(filePath).pipe(res);
      }
      return;
    }

    // Endpoint 6: WebCodecs GOP & Sample Index for MP4 Assets (PRD §2.3 / TC-SYNC-02)
    if (req.method === 'GET' && url.pathname.startsWith('/api/media/webcodecs-index/')) {
      const filename = url.pathname.slice('/api/media/webcodecs-index/'.length);
      const allowedAssets = new Set([
        'sync_test_1080p60_15s.mp4',
        'sync_test_complex_gop24_24fps_15s.mp4',
        'sync_test_broadcast_gop6_30fps_15s.mp4'
      ]);
      if (!allowedAssets.has(filename)) {
        res.statusCode = 404;
        res.end(JSON.stringify({ error: 'MEDIA_NOT_FOUND', filename }));
        return;
      }

      const filePath = this.resolveSyncAssetPath(filename);
      if (!fs.existsSync(filePath)) {
        res.statusCode = 404;
        res.end(JSON.stringify({ error: 'MEDIA_FILE_MISSING', filename }));
        return;
      }

      try {
        let idx = this.mp4IndexCache.get(filename);
        if (!idx) {
          idx = parseMp4VideoIndex(filePath);
          this.mp4IndexCache.set(filename, idx);
        }
        res.statusCode = 200;
        res.end(JSON.stringify(idx));
      } catch (err: any) {
        res.statusCode = 500;
        res.end(JSON.stringify({ error: 'MP4_DEMUX_ERROR', message: err.message }));
      }
      return;
    }

    // Endpoint 7: M7 Export Artifact HTTP Streaming with Range & Security Validation
    const rawUrlPath = (req.url ?? '/').split('?')[0];
    if (
      (req.method === 'GET' || req.method === 'HEAD') &&
      (url.pathname.startsWith('/api/exports/') || rawUrlPath.startsWith('/api/exports/'))
    ) {
      const rawSegment = rawUrlPath.startsWith('/api/exports/')
        ? rawUrlPath.slice('/api/exports/'.length)
        : url.pathname.slice('/api/exports/'.length);

      let decodedJobId = '';
      try {
        decodedJobId = decodeURIComponent(rawSegment);
      } catch {
        res.statusCode = 400;
        res.end(JSON.stringify({ error: 'INVALID_JOB_ID', message: 'Malformed jobId encoding' }));
        return;
      }

      if (
        !rawSegment ||
        rawSegment.includes('/') ||
        rawSegment.includes('\\') ||
        decodedJobId.includes('/') ||
        decodedJobId.includes('\\') ||
        decodedJobId.includes('..') ||
        !SAFE_JOB_ID_REGEX.test(decodedJobId)
      ) {
        res.statusCode = 400;
        res.end(JSON.stringify({ error: 'INVALID_JOB_ID', jobId: rawSegment }));
        return;
      }

      const filePath = this.getRenderJobRunner().getArtifactPath(decodedJobId);
      if (!filePath || !fs.existsSync(filePath)) {
        res.statusCode = 404;
        res.end(JSON.stringify({ error: 'EXPORT_NOT_FOUND', jobId: decodedJobId }));
        return;
      }

      const stat = fs.statSync(filePath);
      const fileSize = stat.size;
      const ext = path.extname(filePath).toLowerCase();
      const contentType = ext === '.mov' ? 'video/quicktime' : 'video/mp4';
      const rangeHeader = req.headers.range;

      res.setHeader('Content-Type', contentType);
      res.setHeader('Accept-Ranges', 'bytes');
      res.setHeader('Cache-Control', 'no-store');
      res.setHeader('Access-Control-Allow-Origin', '*');

      if (rangeHeader) {
        const match = /^bytes=(\d*)-(\d*)$/.exec(rangeHeader.trim());
        if (!match) {
          res.statusCode = 416;
          res.setHeader('Content-Range', `bytes */${fileSize}`);
          res.end();
          return;
        }
        const start = match[1] ? parseInt(match[1], 10) : 0;
        const end = match[2] ? Math.min(parseInt(match[2], 10), fileSize - 1) : fileSize - 1;
        if (start >= fileSize || start > end) {
          res.statusCode = 416;
          res.setHeader('Content-Range', `bytes */${fileSize}`);
          res.end();
          return;
        }
        res.statusCode = 206;
        res.setHeader('Content-Range', `bytes ${start}-${end}/${fileSize}`);
        res.setHeader('Content-Length', String(end - start + 1));
        if (req.method === 'HEAD') {
          res.end();
          return;
        }
        fs.createReadStream(filePath, { start, end }).pipe(res);
      } else {
        res.statusCode = 200;
        res.setHeader('Content-Length', String(fileSize));
        if (req.method === 'HEAD') {
          res.end();
          return;
        }
        fs.createReadStream(filePath).pipe(res);
      }
      return;
    }

    // Fallback 404
    res.statusCode = 404;
    res.end(JSON.stringify({ error: 'NOT_FOUND', path: url.pathname }));
  }

  private resolveSyncAssetPath(filename: string): string {
    const parentPath = path.resolve(process.cwd(), '..', 'tests', 'tc_sync_01', filename);
    if (fs.existsSync(parentPath)) return parentPath;
    return path.resolve(process.cwd(), 'tests', 'tc_sync_01', filename);
  }

  private resolveCatalogPath(): string {
    const parentPath = path.resolve(process.cwd(), '..', 'openmotion_catalog_index.json');
    if (fs.existsSync(parentPath)) return parentPath;
    return path.resolve(process.cwd(), 'openmotion_catalog_index.json');
  }

  private handleWsConnection(ws: WebSocket, _req: http.IncomingMessage) {
    this.wsClients.add(ws);
    const clientId = `client_${Date.now()}_${Math.random().toString(36).substring(2, 7)}`;
    console.log(`[VAC-WS] Client connected: ${clientId} (Total active: ${this.wsClients.size})`);

    ws.on('message', (rawMessage: string) => {
      try {
        const payload = JSON.parse(rawMessage.toString());
        this.handleJsonRpc(ws, payload, clientId);
      } catch (err: any) {
        ws.send(
          JSON.stringify({
            jsonrpc: '2.0',
            error: { code: -32700, message: 'Parse error', data: err.message },
            id: null
          })
        );
      }
    });

    ws.on('close', () => {
      this.wsClients.delete(ws);
      console.log(`[VAC-WS] Client disconnected: ${clientId} (Remaining active: ${this.wsClients.size})`);
    });

    // Send initial connection welcome banner
    ws.send(
      JSON.stringify({
        jsonrpc: '2.0',
        method: 'daemon.connected',
        params: {
          clientId,
          serverVersion: '1.0.0',
          activePort: this.port,
          pid: process.pid,
          time: Date.now()
        }
      })
    );
  }

  private handleJsonRpc(ws: WebSocket, msg: any, clientId: string) {
    if (!msg || typeof msg !== 'object' || Array.isArray(msg)) {
      ws.send(
        JSON.stringify({
          jsonrpc: '2.0',
          error: { code: -32600, message: 'Invalid Request: payload must be a JSON object' },
          id: null
        })
      );
      return;
    }

    const { id, method, params } = msg;

    if (typeof method !== 'string' || method.length === 0) {
      ws.send(
        JSON.stringify({
          jsonrpc: '2.0',
          error: { code: -32600, message: 'Invalid Request: method must be a non-empty string' },
          id: id ?? null
        })
      );
      return;
    }

    switch (method) {
      case 'ping':
        ws.send(JSON.stringify({ jsonrpc: '2.0', result: 'pong', id, timestamp: Date.now() }));
        break;

      case 'handshake':
        ws.send(
          JSON.stringify({
            jsonrpc: '2.0',
            result: {
              status: 'ESTABLISHED',
              clientId,
              serverVersion: '1.0.0',
              capabilities: [
                'ast-sync',
                'diff-view',
                'telemetry-hud',
                'earshot-mix',
                'render-preflight',
                'render-export',
                'file-watcher',
                'workspace-manager',
                'ai-director'
              ]
            },
            id
          })
        );
        break;

      case 'project.getMetadata':
        ws.send(
          JSON.stringify({
            jsonrpc: '2.0',
            result: {
              projectId: 'vac_studio_core',
              name: 'Video-as-Code Studio',
              fps: 60,
              durationInFrames: 900,
              resolution: [1920, 1080],
              bpm: 120
            },
            id
          })
        );
        break;

      case 'timeline.getMotionIR': {
        const targetPath = params?.targetFile || path.resolve(process.cwd(), 'src', 'acts', 'Act1.tsx');
        try {
          const result = parseAstToMotionIR(targetPath);
          ws.send(
            JSON.stringify({
              jsonrpc: '2.0',
              result: {
                status: 'SUCCESS',
                scenes: result.scenes,
                totalNodes: result.rawNodeCount
              },
              id
            })
          );
        } catch (err: any) {
          ws.send(
            JSON.stringify({
              jsonrpc: '2.0',
              error: { code: -32000, message: err.message },
              id
            })
          );
        }
        break;
      }

      case 'timeline.mutateSceneDuration': {
        const { sceneId, newDurationInFrames, targetFile } = params ?? {};
        if (!sceneId || typeof sceneId !== 'string') {
          ws.send(
            JSON.stringify({
              jsonrpc: '2.0',
              error: { code: -32602, message: 'Invalid params: sceneId is required and must be a string' },
              id
            })
          );
          break;
        }

        if (
          typeof newDurationInFrames !== 'number' ||
          !Number.isInteger(newDurationInFrames) ||
          newDurationInFrames <= 0
        ) {
          ws.send(
            JSON.stringify({
              jsonrpc: '2.0',
              error: { code: -32602, message: 'Invalid params: newDurationInFrames must be a strictly positive integer number' },
              id
            })
          );
          break;
        }

        const durationNum = newDurationInFrames;

        const targetPath = targetFile || path.resolve(process.cwd(), 'tests', 'fixtures', 'ast_sample_act1.tsx');

        attemptSceneMutation(targetPath, sceneId, durationNum)
          .then((res) => {
            ws.send(
              JSON.stringify({
                jsonrpc: '2.0',
                result: {
                  status: res.code,
                  success: res.success,
                  blocked: res.blocked,
                  ownership: res.ownership,
                  isReadOnly: res.isReadOnly,
                  warningMessage: res.warningMessage,
                  bytesModified: res.bytesModified,
                  sceneId: res.sceneId,
                  duration: res.duration
                },
                id
              })
            );
          })
          .catch((err: any) => {
            ws.send(
              JSON.stringify({
                jsonrpc: '2.0',
                error: { code: -32000, message: err.message },
                id
              })
            );
          });
        break;
      }

      case 'templates.search': {
        if (params?.query !== undefined && typeof params.query !== 'string') {
          ws.send(JSON.stringify({ jsonrpc: '2.0', error: { code: -32602, message: 'Invalid params: query must be a string' }, id }));
          break;
        }
        if (params?.limit !== undefined && (typeof params.limit !== 'number' || !Number.isInteger(params.limit) || params.limit <= 0 || params.limit > 200)) {
          ws.send(JSON.stringify({ jsonrpc: '2.0', error: { code: -32602, message: 'Invalid params: limit must be an integer between 1 and 200' }, id }));
          break;
        }
        try {
          const query = params?.query ?? '';
          const limit = params?.limit ?? 30;
          const catalog = loadCatalogIndex(this.resolveCatalogPath());
          const matches = searchCatalog(catalog, query, limit);
          ws.send(JSON.stringify({ jsonrpc: '2.0', result: { total: catalog.length, matches }, id }));
        } catch (err: any) {
          ws.send(JSON.stringify({ jsonrpc: '2.0', error: { code: -32000, message: err.message }, id }));
        }
        break;
      }

      case 'templates.dryRun': {
        if (params?.templateId !== undefined && (typeof params.templateId !== 'string' || params.templateId.trim().length === 0)) {
          ws.send(JSON.stringify({ jsonrpc: '2.0', error: { code: -32602, message: 'Invalid params: templateId must be a non-empty string' }, id }));
          break;
        }
        if (params?.query !== undefined && typeof params.query !== 'string') {
          ws.send(JSON.stringify({ jsonrpc: '2.0', error: { code: -32602, message: 'Invalid params: query must be a string' }, id }));
          break;
        }
        const targetTemplateId = params?.templateId;
        const query = params?.query ?? '';
        loadCatalogAndDryRun({
          catalogIndexPath: this.resolveCatalogPath(),
          query,
          targetTemplateId
        })
          .then((res) => {
            ws.send(JSON.stringify({ jsonrpc: '2.0', result: res, id }));
          })
          .catch((err: any) => {
            ws.send(JSON.stringify({ jsonrpc: '2.0', error: { code: -32000, message: err.message }, id }));
          });
        break;
      }

      case 'project.watchFile': {
        const rawTarget = params?.targetPath ?? params?.filePath;
        if (typeof rawTarget !== 'string' || rawTarget.trim().length === 0) {
          ws.send(
            JSON.stringify({
              jsonrpc: '2.0',
              error: { code: -32602, message: 'Invalid params: targetPath must be a non-empty string' },
              id
            })
          );
          break;
        }
        if (
          params?.debounceMs !== undefined &&
          (typeof params.debounceMs !== 'number' || !Number.isFinite(params.debounceMs) || params.debounceMs < 0)
        ) {
          ws.send(
            JSON.stringify({
              jsonrpc: '2.0',
              error: { code: -32602, message: 'Invalid params: debounceMs must be a non-negative number' },
              id
            })
          );
          break;
        }
        try {
          const watchedPath = this.startProjectWatcher(rawTarget.trim(), params?.debounceMs);
          ws.send(
            JSON.stringify({
              jsonrpc: '2.0',
              result: {
                status: 'WATCHING',
                targetPath: watchedPath
              },
              id
            })
          );
        } catch (err: any) {
          ws.send(
            JSON.stringify({
              jsonrpc: '2.0',
              error: { code: -32000, message: err?.message ?? 'Failed to start project file watcher' },
              id
            })
          );
        }
        break;
      }

      case 'render.preflight': {
        try {
          if (isRenderPipelineMethod(method)) {
            const result = this.renderHandlers[method](params ?? {});
            ws.send(JSON.stringify({ jsonrpc: '2.0', result, id }));
          }
        } catch (err: any) {
          ws.send(
            JSON.stringify({
              jsonrpc: '2.0',
              error: { code: -32000, message: err?.message ?? 'Render pipeline execution failed' },
              id
            })
          );
        }
        break;
      }

      case 'render.start': {
        try {
          const shouldExecuteRealRender =
            params?.executeRender === true || typeof params?.preset === 'string';
          if (shouldExecuteRealRender) {
            const runner = this.getRenderJobRunner();
            const preflightInput =
              params?.preflightInput && typeof params.preflightInput === 'object'
                ? params.preflightInput
                : {
                    evaluatedAtFrame: params?.evaluatedAtFrame,
                    fps: params?.fps,
                    hb12: params?.hb12,
                    hb17: params?.hb17,
                    hb18: params?.hb18,
                    hb19: params?.hb19
                  };
            const result = runner.startJob({
              projectId: params?.projectId,
              projectName: params?.projectName,
              engine: params?.engine,
              preset: params?.preset,
              width: params?.width,
              height: params?.height,
              fps: params?.fps,
              totalFrames: params?.totalFrames,
              outputDir: params?.outputDir,
              preflightInput
            });
            if (!result.blocked && result.job) {
              result.job.artifactUrl = `/api/exports/${result.jobId}`;
            }
            ws.send(JSON.stringify({ jsonrpc: '2.0', result, id }));
          } else {
            const result = this.renderHandlers['render.start'](params ?? {});
            ws.send(JSON.stringify({ jsonrpc: '2.0', result, id }));
          }
        } catch (err: any) {
          ws.send(
            JSON.stringify({
              jsonrpc: '2.0',
              error: { code: -32000, message: err?.message ?? 'Render start execution failed' },
              id
            })
          );
        }
        break;
      }

      case 'render.cancel': {
        if (typeof params?.jobId !== 'string' || params.jobId.trim().length === 0) {
          ws.send(
            JSON.stringify({
              jsonrpc: '2.0',
              error: { code: -32602, message: 'Invalid params: jobId must be a non-empty string' },
              id
            })
          );
          break;
        }
        try {
          const result = this.getRenderJobRunner().cancelJob(params.jobId.trim());
          ws.send(JSON.stringify({ jsonrpc: '2.0', result, id }));
        } catch (err: any) {
          ws.send(
            JSON.stringify({
              jsonrpc: '2.0',
              error: { code: -32000, message: err?.message ?? 'Render cancel failed' },
              id
            })
          );
        }
        break;
      }

      case 'render.status': {
        if (typeof params?.jobId !== 'string' || params.jobId.trim().length === 0) {
          ws.send(
            JSON.stringify({
              jsonrpc: '2.0',
              error: { code: -32602, message: 'Invalid params: jobId must be a non-empty string' },
              id
            })
          );
          break;
        }
        try {
          const job = this.getRenderJobRunner().getJob(params.jobId.trim());
          const normalized = job ? { ...job, artifactUrl: `/api/exports/${job.jobId}` } : null;
          ws.send(JSON.stringify({ jsonrpc: '2.0', result: normalized, id }));
        } catch (err: any) {
          ws.send(
            JSON.stringify({
              jsonrpc: '2.0',
              error: { code: -32000, message: err?.message ?? 'Render status lookup failed' },
              id
            })
          );
        }
        break;
      }

      case 'render.listJobs': {
        try {
          const jobs = this.getRenderJobRunner()
            .listJobs()
            .map((j) => ({ ...j, artifactUrl: `/api/exports/${j.jobId}` }));
          ws.send(JSON.stringify({ jsonrpc: '2.0', result: jobs, id }));
        } catch (err: any) {
          ws.send(
            JSON.stringify({
              jsonrpc: '2.0',
              error: { code: -32000, message: err?.message ?? 'Render listJobs failed' },
              id
            })
          );
        }
        break;
      }

      case 'project.list':
      case 'project.open':
      case 'project.create':
      case 'project.readSource':
      case 'project.writeSource':
      case 'project.mutateSceneDuration': {
        if (isWorkspaceMethod(method)) {
          const handlers = this.getWorkspaceHandlers();
          Promise.resolve()
            .then(() => (handlers[method] as (p: any) => any)(params ?? {}))
            .then((result: any) => {
              if (
                method === 'project.open' &&
                result?.ok === true &&
                result?.project?.rootDir &&
                result?.project?.entryFile
              ) {
                try {
                  const entryAbsPath = path.resolve(result.project.rootDir, result.project.entryFile);
                  this.startProjectWatcher(entryAbsPath);
                } catch (watchErr: any) {
                  console.warn(`[VAC-WATCHER] Failed to attach watcher on project.open: ${watchErr?.message ?? watchErr}`);
                }
              }
              ws.send(JSON.stringify({ jsonrpc: '2.0', result, id }));
            })
            .catch((err: any) => {
              ws.send(
                JSON.stringify({
                  jsonrpc: '2.0',
                  error: { code: -32000, message: err?.message ?? `Workspace RPC ${method} failed` },
                  id
                })
              );
            });
        }
        break;
      }

      case 'ai.prompt':
      case 'ai.status': {
        if (isAiDirectorMethod(method)) {
          Promise.resolve()
            .then(() => (this.aiDirectorHandlers[method] as (p: any) => any)(params ?? {}))
            .then((result: any) => {
              ws.send(JSON.stringify({ jsonrpc: '2.0', result, id }));
            })
            .catch((err: any) => {
              ws.send(
                JSON.stringify({
                  jsonrpc: '2.0',
                  error: { code: -32000, message: err?.message ?? `AI Director RPC ${method} failed` },
                  id
                })
              );
            });
        }
        break;
      }

      default:
        ws.send(
          JSON.stringify({
            jsonrpc: '2.0',
            error: { code: -32601, message: `Method not found: ${method}` },
            id
          })
        );
    }
  }
}

// Standalone execution entry
if (process.argv[1] && process.argv[1].endsWith('index.ts') || process.argv[1]?.endsWith('index.js')) {
  const daemon = new VacStudioDaemon();
  daemon.start().then((info) => {
    console.log(`[VAC-DAEMON] VAC Studio Daemon is live on port ${info.port} (PID ${process.pid})`);
  }).catch((err) => {
    console.error(`[VAC-DAEMON-ERROR] Failed to start:`, err);
    process.exit(1);
  });
}
