import { useState, useEffect, useRef, useCallback, lazy, Suspense } from 'react';
import {
  Play,
  Pause,
  SkipBack,
  SkipForward,
  RotateCcw,
  Grid,
  Maximize2,
  Minimize2
} from './components/icons';
import { DaemonDiscovery, DiscoveryResult } from './client/bootstrap';
import { VacRpcClient, ConnectionState } from './client/ws_client';

import { useStudioI18n } from './i18n/studioI18n';
import { TopCommandBar } from './components/shell/TopCommandBar';
import {
  LeftActivityDrawer,
  type LeftRailTab,
  type ArmoryTemplateCard,
  type WorkspaceProjectOption
} from './components/shell/LeftActivityDrawer';
import {
  RightInspectorDrawer,
  type InspectorTabId
} from './components/shell/RightInspectorDrawer';
import type { LiveCodeAstStatus } from './components/inspector/LiveCodeEditorPanel';
import type {
  AiDirectorUiPatch,
  AiDirectorUiResponse
} from './components/inspector/AiDirectorPanel';
import {
  ExportPreflightModal,
  type PreflightResultSummary,
  type ExportPresetId,
  type ExportRenderJobState
} from './components/shell/ExportPreflightModal';
import { HyperFramesHost } from './components/stage/HyperFramesHost';
import { VectorHost } from './components/stage/VectorHost';
import { SplitDiffView } from './components/stage/SplitDiffView';
import { DiffOverlayBadge } from './components/stage/DiffOverlayBadge';
import { RigidTimeline, RigidTimelineMotionIR } from './components/timeline/RigidTimeline';
import { EarshotBankPanel } from './components/dock/EarshotBankPanel';
import { useStudioTelemetry, type SpringTelemetryParams } from './hooks/useStudioTelemetry';
import {
  createInitialEngineMotionIRMap,
  type VacEngineId
} from './data/engineMotionIR';
import { WebAudioMasterClock } from './audio/WebAudioMasterClock';
import { createScrubDiffController } from './sync/scrubDiffController';
import { createVisibilityGuard } from './sync/visibilityGuard';

const RemotionHost = lazy(() =>
  import('./components/stage/RemotionHost').then((m) => ({ default: m.RemotionHost }))
);

type StageAspectRatio = '16:9' | '9:16' | '1:1' | '4:5';

const STAGE_ASPECT_RATIOS: StageAspectRatio[] = ['16:9', '9:16', '1:1', '4:5'];

const STAGE_ASPECT_SPECS: Record<
  StageAspectRatio,
  { ratio: number; cssRatio: string; width: number; height: number; label: string; titleKey: string }
> = {
  '16:9': { ratio: 16 / 9, cssRatio: '16 / 9', width: 1920, height: 1080, label: '1920 × 1080', titleKey: 'stage.aspect16_9' },
  '9:16': { ratio: 9 / 16, cssRatio: '9 / 16', width: 1080, height: 1920, label: '1080 × 1920', titleKey: 'stage.aspect9_16' },
  '1:1': { ratio: 1, cssRatio: '1 / 1', width: 1080, height: 1080, label: '1080 × 1080', titleKey: 'stage.aspect1_1' },
  '4:5': { ratio: 4 / 5, cssRatio: '4 / 5', width: 1080, height: 1350, label: '1080 × 1350', titleKey: 'stage.aspect4_5' }
};

export function App() {
  const { locale, setLocale, t } = useStudioI18n();

  // Connection State
  const [discovery, setDiscovery] = useState<DiscoveryResult | null>(null);
  const [connState, setConnState] = useState<ConnectionState>('DISCONNECTED');
  const [probing, setProbing] = useState(false);
  const [_probeError, setProbeError] = useState<string | null>(null);
  const rpcClientRef = useRef<VacRpcClient | null>(null);

  // Studio Player State
  const [isPlaying, setIsPlaying] = useState(false);
  const [currentFrame, setCurrentFrame] = useState(128);
  const [totalFrames, setTotalFrames] = useState(900);
  const [fps, setFps] = useState(60);
  const totalFramesRef = useRef(900);
  const queryEngine = typeof window !== 'undefined'
    ? (new URLSearchParams(window.location.search).get('engine') as 'remotion' | 'hyperframes' | 'motion2code' | null)
    : null;
  const [activeEngine, setActiveEngine] = useState<'remotion' | 'hyperframes' | 'motion2code'>(
    queryEngine === 'hyperframes' || queryEngine === 'motion2code' ? queryEngine : 'remotion'
  );
  const [engineReady, setEngineReady] = useState(false);

  // Apple × Antigravity Shell Drawer & Modal State (persisted in localStorage)
  const [leftDrawerOpen, setLeftDrawerOpen] = useState<boolean>(() => {
    if (typeof window === 'undefined') return true;
    try {
      const stored = window.localStorage.getItem('vac_studio_left_drawer_open');
      return stored === null ? true : stored === 'true';
    } catch {
      return true;
    }
  });
  const [leftTab, setLeftTab] = useState<LeftRailTab>('explorer');
  const [rightDrawerOpen, setRightDrawerOpen] = useState<boolean>(() => {
    if (typeof window === 'undefined') return true;
    try {
      const stored = window.localStorage.getItem('vac_studio_right_drawer_open');
      return stored === null ? true : stored === 'true';
    } catch {
      return true;
    }
  });
  const [rightTab, setRightTab] = useState<InspectorTabId>('hud');
  const [selectedSceneId, setSelectedSceneId] = useState<string | null>(null);
  const [preflightModalOpen, setPreflightModalOpen] = useState(false);
  const [preflightResult, setPreflightResult] = useState<PreflightResultSummary | null>(null);
  const [selectedExportPreset, setSelectedExportPreset] = useState<ExportPresetId>('mp4_h264');
  const [activeRenderJob, setActiveRenderJob] = useState<ExportRenderJobState | null>(null);
  const discoveryPortRef = useRef<number | null>(null);

  useEffect(() => {
    discoveryPortRef.current = discovery?.port ?? null;
  }, [discovery?.port]);

  useEffect(() => {
    try {
      window.localStorage.setItem('vac_studio_left_drawer_open', String(leftDrawerOpen));
    } catch {
      // Ignore storage restrictions
    }
  }, [leftDrawerOpen]);

  useEffect(() => {
    try {
      window.localStorage.setItem('vac_studio_right_drawer_open', String(rightDrawerOpen));
    } catch {
      // Ignore storage restrictions
    }
  }, [rightDrawerOpen]);

  const [templateQuery, setTemplateQuery] = useState('');
  const [templateResults, setTemplateResults] = useState<ArmoryTemplateCard[]>([]);
  const [templateTotal, setTemplateTotal] = useState<number | null>(null);
  const [templateDryRunStatus, setTemplateDryRunStatus] = useState<string | null>(null);
  const [showSafeGuides, setShowSafeGuides] = useState(true);
  const [showSplitDiff, setShowSplitDiff] = useState(false);
  const [aspectRatio, setAspectRatio] = useState<StageAspectRatio>('16:9');
  const [isStageFullscreen, setIsStageFullscreen] = useState(false);
  const [isFallbackFullscreen, setIsFallbackFullscreen] = useState(false);
  const [stageBounds, setStageBounds] = useState<{ width: number; height: number }>({ width: 0, height: 0 });
  const [motionIRByEngine, setMotionIRByEngine] = useState<Record<VacEngineId, RigidTimelineMotionIR>>(
    () => createInitialEngineMotionIRMap()
  );
  const motionIR = motionIRByEngine[activeEngine];
  const [opaqueToastMessage, setOpaqueToastMessage] = useState<string | null>(null);
  const [astSyncStatus, setAstSyncStatus] = useState<'CLEAN' | 'DIRTY' | 'SYNCING' | 'LOCKED'>('CLEAN');
  const [renderStatus, setRenderStatus] = useState<string | null>(null);
  const [isRendering, setIsRendering] = useState(false);

  // M6 Real Disk Workspace, Bidirectional Code Editor & AI Director State
  const [projects, setProjects] = useState<WorkspaceProjectOption[]>([]);
  const [activeProjectId, setActiveProjectId] = useState<string | null>(null);
  const activeProjectIdRef = useRef<string | null>(null);
  const [sourceCode, setSourceCode] = useState<string | null>(null);
  const [sourceFilePath, setSourceFilePath] = useState<string | undefined>(undefined);
  const [codeAstStatus, setCodeAstStatus] = useState<LiveCodeAstStatus>('CLEAN');
  const codeAstStatusRef = useRef<LiveCodeAstStatus>('CLEAN');
  const [codeSyntaxError, setCodeSyntaxError] = useState<string | null>(null);
  const [isCreatingProject, setIsCreatingProject] = useState(false);

  useEffect(() => {
    activeProjectIdRef.current = activeProjectId;
  }, [activeProjectId]);

  useEffect(() => {
    codeAstStatusRef.current = codeAstStatus;
  }, [codeAstStatus]);
  const opaqueToastTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const wsNotificationUnsubRef = useRef<(() => void) | null>(null);
  const audioClockRef = useRef<WebAudioMasterClock | null>(null);
  const stageContainerRef = useRef<HTMLDivElement | null>(null);
  const activeEngineRef = useRef<VacEngineId>(activeEngine);
  const prevEngineRef = useRef<VacEngineId>(activeEngine);
  const currentFrameRef = useRef<number>(currentFrame);
  const refDiffCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const refRoiCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const refVideoRef = useRef<HTMLVideoElement | null>(null);
  const scrubCtrlRef = useRef<ReturnType<typeof createScrubDiffController> | null>(null);
  const visGuardRef = useRef<ReturnType<typeof createVisibilityGuard> | null>(null);

  useEffect(() => {
    activeEngineRef.current = activeEngine;
  }, [activeEngine]);

  useEffect(() => {
    currentFrameRef.current = currentFrame;
  }, [currentFrame]);

  // Live M4 Studio Telemetry (HB17, HB12, HB18, Earshot BS.1770 / HB19)
  const {
    hudSnapshot,
    hb17,
    hb12,
    hb18,
    earshotMetrics,
    exportLocked,
    dampingSuggestion,
    applyDampingFix,
    setSpringParams,
    springParams
  } = useStudioTelemetry({
    currentFrame,
    fps,
    isPlaying
  });

  const handleChangeSpringParams = useCallback(
    (next: Partial<SpringTelemetryParams>) => {
      setSpringParams((prev) => ({ ...prev, ...next }));
    },
    [setSpringParams]
  );

  const hb12Warning =
    hb12.violated || hb12.occupancyPercent < 70 || hb12.occupancyPercent > 80
      ? `HB12: Visual fullness ${hb12.occupancyPercent.toFixed(1)}% outside 70-80%`
      : null;

  const showOpaqueToast = useCallback((message: string) => {
    setOpaqueToastMessage(message);
    setAstSyncStatus('LOCKED');
    if (opaqueToastTimerRef.current) {
      clearTimeout(opaqueToastTimerRef.current);
    }
    opaqueToastTimerRef.current = setTimeout(() => {
      setOpaqueToastMessage(null);
      setAstSyncStatus('CLEAN');
      opaqueToastTimerRef.current = null;
    }, 5000);
  }, []);

  useEffect(() => {
    return () => {
      if (opaqueToastTimerRef.current) {
        clearTimeout(opaqueToastTimerRef.current);
      }
    };
  }, []);

  // Initialize Web Audio Master Clock & M1.3 Dual-Stream Sync Controllers (mount once)
  useEffect(() => {
    const clock = new WebAudioMasterClock(60, 900);
    audioClockRef.current = clock;
    clock.init();

    const seekRemotionDirect = (frame: number) => {
      if (typeof (window as any).__VAC_REMOTION_SEEK_DIRECT__ === 'function') {
        (window as any).__VAC_REMOTION_SEEK_DIRECT__(frame);
      }
      if (typeof (window as any).__VAC_SET_PLAYHEAD_FRAME__ === 'function') {
        (window as any).__VAC_SET_PLAYHEAD_FRAME__(frame);
      }
    };

    const scrubCtrl = createScrubDiffController({
      fps: 60,
      totalFrames: 900,
      getVideo: () => refVideoRef.current,
      getCanvas: () => refDiffCanvasRef.current,
      getRoiCanvas: () => refRoiCanvasRef.current,
      seekClock: (frame) => clock.seek(frame),
      seekRemotion: seekRemotionDirect,
      setClockTotalFrames: (n) => clock.setTotalFrames(n),
      setClockFps: (f) => clock.setFps(f)
    });
    scrubCtrlRef.current = scrubCtrl;

    const visGuard = createVisibilityGuard({
      clock,
      getVideo: () => refVideoRef.current,
      getCanvas: () => refDiffCanvasRef.current,
      getRoiCanvas: () => refRoiCanvasRef.current,
      seekRemotion: seekRemotionDirect,
      onPauseUi: () => setIsPlaying(false),
      onResumeUi: () => setIsPlaying(true)
    });
    visGuardRef.current = visGuard;

    (window as any).__VAC_GET_MASTER_CLOCK_TIME_S__ = () => clock.getCurrentTime();
    (window as any).__VAC_GET_MASTER_CLOCK_TIME_AT_MS__ = (nowMs: number) => clock.getCurrentTimeAt(nowMs);
    (window as any).__VAC_GET_AUDIO_CLOCK_AT_DISPLAY_MS__ = (expectedDisplayTimeMs: number) =>
      clock.getAudioTimeAtDisplayMs(expectedDisplayTimeMs);
    (window as any).__VAC_GET_MASTER_CLOCK_STATE__ = () => clock.getState();
    (window as any).__VAC_SELECT_DIFF_ASSET__ = async (
      assetId: string,
      nFrames: number,
      assetFps = 60,
      mediaUrl = ''
    ) => {
      totalFramesRef.current = nFrames;
      setTotalFrames(nFrames);
      setFps(assetFps);
      const resolvedUrl =
        mediaUrl ||
        (discovery?.port
          ? `http://127.0.0.1:${discovery.port}/api/media/sync-assets/${assetId}.mp4`
          : '');
      await scrubCtrl.selectAsset(assetId, nFrames, assetFps, resolvedUrl);
    };
    (window as any).__VAC_SCRUB_TO_FRAME__ = (frame: number) => scrubCtrl.scrubTo(frame);
    (window as any).__VAC_START_PLAYBACK_AT_FRAME__ = (frame: number) => visGuard.playFrom(frame);
    (window as any).__VAC_RESUME_PLAYBACK__ = () => visGuard.resumePlayback();

    const unsub = clock.subscribe((frame) => {
      // 1. Direct imperative playhead canvas update (0ms GPU draw, 0 React re-renders)
      if (typeof (window as any).__VAC_SET_PLAYHEAD_FRAME__ === 'function') {
        (window as any).__VAC_SET_PLAYHEAD_FRAME__(frame);
      }
      // 2. Direct imperative seek into active engine (remotion / hyperframes)
      // Locks active engine viewport to Web Audio Master Clock tick-for-tick (WBS-1.6 DoD)
      if (typeof (window as any).__VAC_REMOTION_SEEK_DIRECT__ === 'function') {
        (window as any).__VAC_REMOTION_SEEK_DIRECT__(frame);
      }
      // 3. Keep main thread 100% free of React reconciliation during continuous playback;
      // update React state only when paused/looped/reset (PlayheadCanvas draws imperatively at 60fps).
      if (clock.getState() !== 'PLAYING' || frame === 0 || frame === totalFramesRef.current - 1) {
        setCurrentFrame(frame);
      }
    });
    return () => {
      unsub();
      scrubCtrl.dispose();
      visGuard.dispose();
      clock.dispose();
      scrubCtrlRef.current = null;
      visGuardRef.current = null;
      delete (window as any).__VAC_GET_MASTER_CLOCK_TIME_S__;
      delete (window as any).__VAC_GET_MASTER_CLOCK_TIME_AT_MS__;
      delete (window as any).__VAC_GET_AUDIO_CLOCK_AT_DISPLAY_MS__;
      delete (window as any).__VAC_GET_MASTER_CLOCK_STATE__;
      delete (window as any).__VAC_SELECT_DIFF_ASSET__;
      delete (window as any).__VAC_SCRUB_TO_FRAME__;
      delete (window as any).__VAC_START_PLAYBACK_AT_FRAME__;
      delete (window as any).__VAC_RESUME_PLAYBACK__;
      delete (window as any).__VAC_TELEMETRY_SAMPLES__;
    };
  }, []);

  // Auto-load default canonical MP4 reference asset once daemon port is discovered
  useEffect(() => {
    if (!discovery?.port || !scrubCtrlRef.current) return;
    const defaultUrl = `http://127.0.0.1:${discovery.port}/api/media/sync-assets/sync_test_1080p60_15s.mp4`;
    scrubCtrlRef.current.selectAsset('asset_a_900f', 900, 60, defaultUrl).catch(() => {});
  }, [discovery?.port]);

  // Fetch 287-Template Armory catalog when Armory tab is active
  useEffect(() => {
    if (leftTab !== 'armory' || !discovery?.port) return;
    const ctrl = new AbortController();
    fetch(`http://127.0.0.1:${discovery.port}/api/templates?q=${encodeURIComponent(templateQuery)}&limit=20`, {
      signal: ctrl.signal
    })
      .then((r) => (r.ok ? r.json() : null))
      .then((data) => {
        if (data && Array.isArray(data.matches)) {
          setTemplateTotal(typeof data.total === 'number' ? data.total : data.matches.length);
          setTemplateResults(data.matches);
        }
      })
      .catch(() => {});
    return () => ctrl.abort();
  }, [leftTab, templateQuery, discovery?.port]);

  const handleSeek = useCallback(
    (frame: number) => {
      const bounded = Math.max(0, Math.min(totalFramesRef.current - 1, frame));
      if (scrubCtrlRef.current) {
        void scrubCtrlRef.current.scrubTo(bounded);
      } else {
        if (typeof (window as any).__VAC_REMOTION_SEEK_DIRECT__ === 'function') {
          (window as any).__VAC_REMOTION_SEEK_DIRECT__(bounded);
        }
        if (typeof (window as any).__VAC_SET_PLAYHEAD_FRAME__ === 'function') {
          (window as any).__VAC_SET_PLAYHEAD_FRAME__(bounded);
        }
        if (audioClockRef.current) {
          audioClockRef.current.seek(bounded);
        }
      }
      setCurrentFrame(bounded);
    },
    []
  );

  const handleTogglePlay = useCallback(() => {
    if (visGuardRef.current) {
      void visGuardRef.current.togglePlayback();
    } else if (isPlaying) {
      setIsPlaying(false);
      audioClockRef.current?.pause();
    } else {
      setIsPlaying(true);
      audioClockRef.current?.play();
    }
  }, [isPlaying]);

  // Engine-Synced Timeline: when activeEngine changes, sync totalFrames & clamp playhead safely
  useEffect(() => {
    if (prevEngineRef.current === activeEngine) return;
    prevEngineRef.current = activeEngine;
    const nextIR = motionIRByEngine[activeEngine];
    const nextTotal = Math.max(1, nextIR.meta.totalDurationFrames || 900);
    totalFramesRef.current = nextTotal;
    setTotalFrames(nextTotal);
    audioClockRef.current?.setTotalFrames(nextTotal);
    setSelectedSceneId((prev) =>
      prev && nextIR.tracks.scenes.some((s) => s.id === prev) ? prev : null
    );
    const clampedFrame = Math.max(0, Math.min(nextTotal - 1, currentFrameRef.current));
    if (clampedFrame !== currentFrameRef.current) {
      handleSeek(clampedFrame);
    }
  }, [activeEngine, motionIRByEngine, handleSeek]);

  // Measure Center Stage host container so 16:9 / 9:16 / 1:1 / 4:5 fit cleanly with zero overflow
  useEffect(() => {
    const el = stageContainerRef.current;
    if (!el) return;
    const updateBounds = () => {
      setStageBounds({ width: el.clientWidth, height: el.clientHeight });
    };
    updateBounds();
    const ro = new ResizeObserver(updateBounds);
    ro.observe(el);
    return () => ro.disconnect();
  }, [isStageFullscreen, isFallbackFullscreen, leftDrawerOpen, rightDrawerOpen]);

  // Sync native browser Fullscreen API state with React state
  useEffect(() => {
    const onFullscreenChange = () => {
      const isNativeFs = document.fullscreenElement === stageContainerRef.current;
      if (isNativeFs) {
        setIsStageFullscreen(true);
        setIsFallbackFullscreen(false);
      } else {
        setIsStageFullscreen((prev) => (isFallbackFullscreen ? prev : false));
      }
    };
    document.addEventListener('fullscreenchange', onFullscreenChange);
    return () => document.removeEventListener('fullscreenchange', onFullscreenChange);
  }, [isFallbackFullscreen]);

  const handleToggleStageFullscreen = useCallback(async () => {
    if (isStageFullscreen) {
      if (document.fullscreenElement) {
        try {
          await document.exitFullscreen();
        } catch {
          // Ignore exit errors and reset local state
        }
      }
      setIsFallbackFullscreen(false);
      setIsStageFullscreen(false);
      return;
    }

    const el = stageContainerRef.current;
    if (el && typeof el.requestFullscreen === 'function') {
      try {
        await el.requestFullscreen();
        if (document.fullscreenElement === el) {
          setIsStageFullscreen(true);
          setIsFallbackFullscreen(false);
          return;
        }
      } catch {
        // Headless/sandboxed fullscreen unavailable -> graceful CSS overlay fallback
      }
    }
    setIsFallbackFullscreen(true);
    setIsStageFullscreen(true);
  }, [isStageFullscreen]);

  // Keyboard shortcuts: Ctrl+B / Ctrl+Alt+B drawers, Space play/pause (input-guarded), ArrowLeft/Right step, Escape fallback fullscreen
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'b') {
        e.preventDefault();
        if (e.altKey) {
          setRightDrawerOpen((prev) => !prev);
        } else {
          setLeftDrawerOpen((prev) => !prev);
        }
        return;
      }

      if (e.key === 'Escape' && isFallbackFullscreen) {
        e.preventDefault();
        setIsFallbackFullscreen(false);
        setIsStageFullscreen(false);
        return;
      }

      const target = e.target as HTMLElement | null;
      const tagName = target?.tagName?.toUpperCase() ?? '';
      const isEditable =
        tagName === 'INPUT' ||
        tagName === 'TEXTAREA' ||
        tagName === 'SELECT' ||
        Boolean(target?.isContentEditable);

      if (isEditable || e.ctrlKey || e.metaKey || e.altKey) {
        return;
      }

      if (e.code === 'Space' || e.key === ' ') {
        e.preventDefault();
        handleTogglePlay();
      } else if (e.key === 'ArrowLeft') {
        e.preventDefault();
        handleSeek(Math.max(0, currentFrameRef.current - 1));
      } else if (e.key === 'ArrowRight') {
        e.preventDefault();
        handleSeek(Math.min(totalFramesRef.current - 1, currentFrameRef.current + 1));
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [handleTogglePlay, handleSeek, isFallbackFullscreen]);

  const handleBlockedOpaqueEdit = useCallback(
    (sceneId: string, reason: string) => {
      const hasMarker = reason.includes('OPAQUE_USER_CODE');
      const msg = hasMarker
        ? `🔒 ${sceneId}: ${reason}`
        : `🔒 OPAQUE_USER_CODE — ${sceneId}: ${reason}`;
      showOpaqueToast(msg);
    },
    [showOpaqueToast]
  );

  const applyWorkspaceMotionIR = useCallback(
    (incomingIR: any, projectMeta?: { id?: string; name?: string; fps?: number }) => {
      if (!incomingIR) return;
      const rawScenes: any[] = Array.isArray(incomingIR?.tracks?.scenes)
        ? incomingIR.tracks.scenes
        : Array.isArray(incomingIR?.scenes)
          ? incomingIR.scenes
          : [];
      if (rawScenes.length === 0) return;

      const normalizedScenes = rawScenes.map((s: any) => {
        const isOpaque = s.ownership === 'OPAQUE_USER_CODE' || s.isReadOnly === true || s.durationFrames < 0;
        return {
          ...s,
          name: s.name || s.id,
          durationFrames: typeof s.durationFrames === 'number' && s.durationFrames > 0 ? s.durationFrames : 180,
          ownership: isOpaque ? ('OPAQUE_USER_CODE' as const) : ('MANAGED_DECLARATIVE' as const),
          isReadOnly: isOpaque,
          durationEditable: !isOpaque
        };
      });

      const computedTotal = normalizedScenes.reduce(
        (acc, s) => Math.max(acc, (s.startFrame || 0) + Math.max(1, s.durationFrames || 0)),
        0
      );
      const incomingTotal =
        typeof incomingIR?.meta?.totalDurationFrames === 'number' && incomingIR.meta.totalDurationFrames > 0
          ? incomingIR.meta.totalDurationFrames
          : 0;
      const nextTotal = Math.max(incomingTotal, computedTotal) || 900;
      const nextFps =
        typeof projectMeta?.fps === 'number' && projectMeta.fps > 0
          ? projectMeta.fps
          : typeof incomingIR?.meta?.fps === 'number' && incomingIR.meta.fps > 0
            ? incomingIR.meta.fps
            : 60;

      const targetEngine = activeEngineRef.current;
      setMotionIRByEngine((prevMap) => {
        const prev = prevMap[targetEngine];
        return {
          ...prevMap,
          [targetEngine]: {
            ...prev,
            meta: {
              ...prev.meta,
              projectId: projectMeta?.id ?? incomingIR?.meta?.projectId ?? prev.meta.projectId,
              compositionName: projectMeta?.name ?? incomingIR?.meta?.compositionName ?? prev.meta.compositionName,
              fps: nextFps,
              totalDurationFrames: nextTotal
            },
            tracks: {
              ...prev.tracks,
              scenes: normalizedScenes,
              fragments:
                Array.isArray(incomingIR?.tracks?.fragments) && incomingIR.tracks.fragments.length > 0
                  ? incomingIR.tracks.fragments
                  : prev.tracks.fragments,
              audioCues:
                Array.isArray(incomingIR?.tracks?.audioCues) && incomingIR.tracks.audioCues.length > 0
                  ? incomingIR.tracks.audioCues
                  : prev.tracks.audioCues
            }
          }
        };
      });

      totalFramesRef.current = nextTotal;
      setTotalFrames(nextTotal);
      setFps(nextFps);
      audioClockRef.current?.setTotalFrames(nextTotal);
      audioClockRef.current?.setFps(nextFps);
    },
    []
  );

  const handleSelectProject = useCallback(
    async (projectId: string) => {
      if (projectId === '__builtin__') {
        activeProjectIdRef.current = null;
        setActiveProjectId(null);
        setSourceCode(null);
        setSourceFilePath(undefined);
        setCodeAstStatus('CLEAN');
        setCodeSyntaxError(null);
        const defaults = createInitialEngineMotionIRMap();
        const targetEngine = activeEngineRef.current;
        setMotionIRByEngine((prevMap) => ({
          ...prevMap,
          [targetEngine]: defaults[targetEngine]
        }));
        const nextTotal = defaults[targetEngine].meta.totalDurationFrames;
        totalFramesRef.current = nextTotal;
        setTotalFrames(nextTotal);
        audioClockRef.current?.setTotalFrames(nextTotal);
        return;
      }

      const client = rpcClientRef.current;
      if (!client || client.getState() !== 'CONNECTED') return;

      setAstSyncStatus('SYNCING');
      try {
        const res: any = await client.call('project.open', { projectId });
        if (res?.ok && res?.project) {
          activeProjectIdRef.current = res.project.id;
          setActiveProjectId(res.project.id);
          setSourceCode(typeof res.sourceCode === 'string' ? res.sourceCode : '');
          setSourceFilePath(res.project.entryFile || 'src/Video.tsx');
          setCodeAstStatus('CLEAN');
          setCodeSyntaxError(null);
          setAstSyncStatus('CLEAN');
          applyWorkspaceMotionIR(res.motionIR, res.project);
        }
      } catch (err: any) {
        console.warn('[VAC-WORKSPACE] project.open failed:', err?.message ?? err);
        setAstSyncStatus('DIRTY');
      }
    },
    [applyWorkspaceMotionIR]
  );

  const handleCreateProject = useCallback(async () => {
    const client = rpcClientRef.current;
    if (!client || client.getState() !== 'CONNECTED' || isCreatingProject) return;

    setIsCreatingProject(true);
    try {
      const nextIndex = projects.length + 1;
      const createRes: any = await client.call('project.create', {
        name: `Studio Project ${nextIndex}`
      });
      if (createRes?.ok && createRes?.project?.id) {
        const listRes: any = await client.call('project.list', {});
        if (listRes?.ok && Array.isArray(listRes.projects)) {
          setProjects(listRes.projects);
        }
        await handleSelectProject(createRes.project.id);
      }
    } catch (err: any) {
      console.warn('[VAC-WORKSPACE] project.create failed:', err?.message ?? err);
    } finally {
      setIsCreatingProject(false);
    }
  }, [isCreatingProject, projects.length, handleSelectProject]);

  const handleChangeSourceDraft = useCallback(
    (draft: string) => {
      if (codeSyntaxError) {
        setCodeSyntaxError(null);
      }
      if (sourceCode !== null && draft === sourceCode) {
        setCodeAstStatus('CLEAN');
        setAstSyncStatus('CLEAN');
      } else {
        setCodeAstStatus('DIRTY');
      }
    },
    [codeSyntaxError, sourceCode]
  );

  const handleSaveSource = useCallback(
    async (nextSource: string): Promise<{ ok: boolean; error?: string }> => {
      const client = rpcClientRef.current;
      const targetProjectId = activeProjectIdRef.current ?? projects[0]?.id ?? null;
      if (!client || client.getState() !== 'CONNECTED' || !targetProjectId) {
        return {
          ok: false,
          error: locale === 'zh' ? '请先在左侧选择或新建一个磁盘工程' : 'Select or create a disk project first'
        };
      }

      setCodeAstStatus('SAVING');
      setAstSyncStatus('SYNCING');
      try {
        const res: any = await client.call('project.writeSource', {
          projectId: targetProjectId,
          sourceCode: nextSource
        });
        if (res?.ok === true) {
          setSourceCode(typeof res.sourceCode === 'string' ? res.sourceCode : nextSource);
          if (typeof res.filePath === 'string') {
            setSourceFilePath(res.filePath);
          }
          setCodeAstStatus('CLEAN');
          setCodeSyntaxError(null);
          setAstSyncStatus('CLEAN');
          applyWorkspaceMotionIR(res.motionIR);
          return { ok: true };
        }

        const diags = Array.isArray(res?.diagnostics) ? res.diagnostics : [];
        const formattedError =
          diags.length > 0
            ? diags.map((d: any) => `L${d.line}:${d.column} ${d.message}`).join('\n')
            : res?.error || 'SYNTAX_ERROR';
        setCodeAstStatus('SYNTAX_ERROR');
        setCodeSyntaxError(formattedError);
        setAstSyncStatus('DIRTY');
        return { ok: false, error: formattedError };
      } catch (err: any) {
        const msg = err?.message ?? 'WRITE_SOURCE_FAILED';
        setCodeAstStatus('SYNTAX_ERROR');
        setCodeSyntaxError(msg);
        setAstSyncStatus('DIRTY');
        return { ok: false, error: msg };
      }
    },
    [projects, locale, applyWorkspaceMotionIR]
  );

  const handleSendAiPrompt = useCallback(
    async (
      prompt: string,
      options: { apiKey?: string; mode: 'local' | 'gemini' }
    ): Promise<AiDirectorUiResponse> => {
      const client = rpcClientRef.current;
      if (!client || client.getState() !== 'CONNECTED') {
        return {
          ok: false,
          reply: locale === 'zh' ? '守护进程未连接，无法执行 AI 导演指令。' : 'Daemon offline; AI Director unavailable.',
          mode: 'local',
          patches: []
        };
      }

      const currentIR = motionIRByEngine[activeEngineRef.current];
      const res: any = await client.call('ai.prompt', {
        prompt,
        mode: options.mode,
        apiKey: options.apiKey,
        context: {
          projectId: activeProjectIdRef.current ?? currentIR.meta.projectId,
          activeSceneId: selectedSceneId ?? undefined,
          currentFrame: currentFrameRef.current,
          spring: {
            damping: springParams.damping,
            stiffness: springParams.stiffness,
            mass: springParams.mass
          },
          gateHealth: {
            status: exportLocked ? 'BLOCKER' : hb12.violated ? 'WARNING' : 'PASS',
            hb12: hb12.violated ? 'WARNING' : 'PASS',
            hb17: hb17.violated ? 'BLOCKER' : 'PASS',
            hb18: hb18.violated ? 'BLOCKER' : 'PASS',
            hb19: earshotMetrics?.hb19Violated ? 'BLOCKER' : 'PASS'
          },
          motionIR: {
            fps,
            totalDurationFrames: currentIR.meta.totalDurationFrames,
            meta: currentIR.meta,
            scenes: currentIR.tracks.scenes.map((s) => ({
              id: s.id,
              name: s.name,
              sourceFile: s.sourceFile,
              startFrame: s.startFrame,
              durationFrames: s.durationFrames,
              ownership: s.ownership,
              isReadOnly: s.isReadOnly,
              durationEditable: s.durationEditable
            })),
            tracks: {
              scenes: currentIR.tracks.scenes,
              audioCues: currentIR.tracks.audioCues
            }
          }
        }
      });

      const replyText =
        locale === 'zh'
          ? (res?.replyZh || res?.replyEn || '已完成分析。')
          : (res?.replyEn || res?.replyZh || 'Analysis complete.');

      const patches: AiDirectorUiPatch[] = [];
      if (res?.patch && res.patch.type && res.patch.type !== 'INFO_ONLY' && !res?.blockedByOpaqueGuard) {
        const patchType = res.patch.type as string;
        const title =
          patchType === 'SCENE_DURATION_PATCH'
            ? locale === 'zh'
              ? `调整分镜 ${res.patch.sceneId} -> ${res.patch.newDurationFrames} 帧`
              : `Update ${res.patch.sceneId} -> ${res.patch.newDurationFrames}f`
            : patchType === 'SPRING_PARAMS_PATCH'
              ? locale === 'zh'
                ? `临界阻尼修复 (c=${res.patch.damping})`
                : `Critical Damping Fix (c=${res.patch.damping})`
              : locale === 'zh'
                ? `添加 Earshot J-Cut (${res.patch.leadMs}ms)`
                : `Add Earshot J-Cut (${res.patch.leadMs}ms)`;

        patches.push({
          id: `ai-patch-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
          title,
          targetFile: res.patch.sourceFile || sourceFilePath,
          diffPreview: res.diffPreview || JSON.stringify(res.patch, null, 2),
          payload: res.patch
        });
      }

      return {
        ok: Boolean(res?.ok),
        reply: replyText,
        mode: res?.modeUsed === 'gemini' ? 'gemini' : 'local',
        warnings: res?.fallbackReason ? [String(res.fallbackReason)] : [],
        opaqueGuardTriggered: Boolean(res?.blockedByOpaqueGuard),
        patches
      };
    },
    [
      locale,
      motionIRByEngine,
      selectedSceneId,
      springParams,
      exportLocked,
      hb12.violated,
      hb17.violated,
      hb18.violated,
      earshotMetrics?.hb19Violated,
      fps,
      sourceFilePath
    ]
  );

  const handleApplyAiPatch = useCallback(
    async (patch: AiDirectorUiPatch): Promise<{ ok: boolean; message?: string }> => {
      const action = patch.payload as any;
      if (!action || typeof action.type !== 'string') {
        return { ok: false, message: 'INVALID_PATCH_PAYLOAD' };
      }

      if (action.type === 'SCENE_DURATION_PATCH') {
        const client = rpcClientRef.current;
        const targetProjectId = activeProjectIdRef.current;
        if (client && client.getState() === 'CONNECTED' && targetProjectId) {
          setAstSyncStatus('SYNCING');
          const res: any = await client.call('project.mutateSceneDuration', {
            projectId: targetProjectId,
            sceneId: action.sceneId,
            newDurationFrames: action.newDurationFrames
          });
          if (!res?.ok || res?.blocked) {
            const reason = res?.reason || 'OPAQUE_USER_CODE';
            handleBlockedOpaqueEdit(action.sceneId, reason);
            return { ok: false, message: reason };
          }
          setSourceCode(typeof res.sourceCode === 'string' ? res.sourceCode : sourceCode);
          applyWorkspaceMotionIR(res.motionIR);
          setCodeAstStatus('CLEAN');
          setCodeSyntaxError(null);
          setAstSyncStatus('CLEAN');
          return {
            ok: true,
            message: `${action.sceneId} -> ${action.newDurationFrames}f`
          };
        }

        // Local fallback when no disk project is open
        handleMutateSceneDuration(action.sceneId, action.newDurationFrames);
        return {
          ok: true,
          message: `${action.sceneId} -> ${action.newDurationFrames}f`
        };
      }

      if (action.type === 'SPRING_PARAMS_PATCH') {
        setSpringParams((prev) => ({
          ...prev,
          damping: typeof action.damping === 'number' ? action.damping : prev.damping,
          stiffness: typeof action.stiffness === 'number' ? action.stiffness : prev.stiffness,
          mass: typeof action.mass === 'number' ? action.mass : prev.mass
        }));
        return {
          ok: true,
          message: `c=${action.damping}, k=${action.stiffness}, m=${action.mass}`
        };
      }

      if (action.type === 'AUDIO_CUE_PATCH') {
        const targetEngine = activeEngineRef.current;
        setMotionIRByEngine((prevMap) => {
          const prev = prevMap[targetEngine];
          const nextCue = {
            id: `cue-jcut-${action.cueFrame}`,
            soundId: action.soundId || 'earshot_jcut_whoosh',
            triggerFrame: typeof action.cueFrame === 'number' ? action.cueFrame : 0,
            offsetMs: typeof action.leadMs === 'number' ? action.leadMs : -33,
            bedDb: typeof action.duckingDb === 'number' ? action.duckingDb : -9
          };
          return {
            ...prevMap,
            [targetEngine]: {
              ...prev,
              tracks: {
                ...prev.tracks,
                audioCues: [...prev.tracks.audioCues, nextCue]
              }
            }
          };
        });
        return {
          ok: true,
          message: `J-Cut ${action.leadMs}ms @ F${action.cueFrame}`
        };
      }

      return { ok: true };
    },
    [applyWorkspaceMotionIR, handleBlockedOpaqueEdit, setSpringParams, sourceCode]
  );

  const handleMutateSceneDuration = useCallback(
    (sceneId: string, newDurationFrames: number) => {
      const clampedDuration = Math.max(1, Math.round(newDurationFrames));
      const applyLocalSceneDuration = (durationToApply: number) => {
        const targetEngine = activeEngineRef.current;
        setMotionIRByEngine((prevMap) => {
          const prev = prevMap[targetEngine];
          const updatedScenes = prev.tracks.scenes.map((scene) =>
            scene.id === sceneId ? { ...scene, durationFrames: durationToApply } : scene
          );
          const computedTotal = updatedScenes.reduce(
            (acc, s) => Math.max(acc, s.startFrame + Math.max(0, s.durationFrames)),
            0
          );
          return {
            ...prevMap,
            [targetEngine]: {
              ...prev,
              meta: {
                ...prev.meta,
                totalDurationFrames: computedTotal > 0 ? computedTotal : prev.meta.totalDurationFrames
              },
              tracks: {
                ...prev.tracks,
                scenes: updatedScenes
              }
            }
          };
        });
      };

      const client = rpcClientRef.current;
      if (!client || client.getState() !== 'CONNECTED') {
        applyLocalSceneDuration(clampedDuration);
        return;
      }

      setAstSyncStatus('SYNCING');
      const currentProjectId = activeProjectIdRef.current;
      if (currentProjectId) {
        client
          .call('project.mutateSceneDuration', {
            projectId: currentProjectId,
            sceneId,
            newDurationFrames: clampedDuration
          })
          .then((res: any) => {
            if (res?.blocked || res?.code === 'ERR_OPAQUE_USER_CODE') {
              handleBlockedOpaqueEdit(
                sceneId,
                res?.reason || 'OPAQUE_USER_CODE: Read-only imperative scene cannot be mutated'
              );
              return;
            }
            if (res?.ok) {
              if (typeof res.sourceCode === 'string') {
                setSourceCode(res.sourceCode);
              }
              applyWorkspaceMotionIR(res.motionIR);
              setCodeAstStatus('CLEAN');
              setCodeSyntaxError(null);
              setAstSyncStatus('CLEAN');
            } else {
              setAstSyncStatus('DIRTY');
            }
          })
          .catch(() => {
            setAstSyncStatus('DIRTY');
          });
        return;
      }

      client
        .call('timeline.mutateSceneDuration', {
          sceneId,
          newDurationInFrames: clampedDuration
        })
        .then((res: any) => {
          if (res?.blocked || res?.isReadOnly || res?.ownership === 'OPAQUE_USER_CODE') {
            handleBlockedOpaqueEdit(
              sceneId,
              res?.warningMessage || 'OPAQUE_USER_CODE: Read-only imperative scene cannot be mutated'
            );
            return;
          }
          if (res?.success) {
            applyLocalSceneDuration(typeof res.duration === 'number' ? res.duration : clampedDuration);
            setAstSyncStatus('CLEAN');
          } else {
            setAstSyncStatus('DIRTY');
          }
        })
        .catch(() => {
          setAstSyncStatus('DIRTY');
        });
    },
    [handleBlockedOpaqueEdit, applyWorkspaceMotionIR]
  );

  const runPreflightRpc = useCallback(
    async (method: 'render.preflight' | 'render.start', springOverride?: SpringTelemetryParams) => {
      const effectiveSpring = springOverride ?? springParams;
      const client = rpcClientRef.current;
      if (!client || client.getState() !== 'CONNECTED') {
        setRenderStatus('DAEMON_OFFLINE');
        setPreflightResult({
          ok: false,
          blocked: exportLocked,
          status: 'DAEMON_OFFLINE',
          reason: locale === 'zh' ? '守护进程未连接，仅显示本地门禁遥测。' : 'Daemon offline; displaying local gate telemetry.',
          evaluatedAtFrame: currentFrame
        });
        return;
      }

      setIsRendering(true);
      setRenderStatus('PREFLIGHT...');
      try {
        const res: any = await client.call(method, {
          evaluatedAtFrame: currentFrame,
          fps,
          hb17: {
            layerId: effectiveSpring.layerId ?? 'hero-title-text',
            layerType: 'text',
            targetPx: effectiveSpring.targetPx,
            springConfig: {
              damping: effectiveSpring.damping,
              stiffness: effectiveSpring.stiffness,
              mass: effectiveSpring.mass
            },
            springSimulation: {
              fromPx: effectiveSpring.fromPx ?? 0,
              toPx: effectiveSpring.targetPx,
              fps,
              durationFrames: Math.max(60, Math.round(fps * 2)),
              spring: {
                damping: effectiveSpring.damping,
                stiffness: effectiveSpring.stiffness,
                mass: effectiveSpring.mass
              }
            }
          }
        });
        setPreflightResult({
          ok: Boolean(res?.ok),
          blocked: Boolean(res?.blocked),
          status: res?.status,
          exitCode: res?.exitCode,
          jobId: res?.jobId,
          reason: res?.reason,
          evaluatedAtFrame: res?.evaluatedAtFrame ?? currentFrame
        });
        if (res?.blocked) {
          setRenderStatus(`BLOCKED (${res.exitCode ?? 'PREFLIGHT'})`);
        } else if (res?.ok) {
          setRenderStatus(`READY (${res.jobId ?? 'OK'})`);
        } else {
          setRenderStatus(res?.status ?? 'RENDER_UNKNOWN');
        }
      } catch (err: any) {
        setRenderStatus(`ERR: ${err?.message ?? 'RPC_FAILED'}`);
        setPreflightResult({
          ok: false,
          blocked: true,
          status: 'RPC_FAILED',
          reason: err?.message ?? 'RPC_FAILED',
          evaluatedAtFrame: currentFrame
        });
      } finally {
        setIsRendering(false);
      }
    },
    [currentFrame, fps, springParams, exportLocked, locale]
  );

  const handleRenderClick = useCallback(async () => {
    if (exportLocked || isRendering) return;
    setPreflightModalOpen(true);
    await runPreflightRpc('render.start');
  }, [exportLocked, isRendering, runPreflightRpc]);

  const handleOpenPreflight = useCallback(() => {
    setPreflightModalOpen(true);
    if (!isRendering) {
      void runPreflightRpc('render.preflight');
    }
  }, [isRendering, runPreflightRpc]);

  const handleRerunPreflight = useCallback(() => {
    if (isRendering) return;
    void runPreflightRpc(exportLocked ? 'render.preflight' : 'render.start');
  }, [isRendering, exportLocked, runPreflightRpc]);

  const handlePreflightDampingFix = useCallback(() => {
    const fixedSpring: SpringTelemetryParams = {
      ...springParams,
      damping: dampingSuggestion
    };
    applyDampingFix();
    setPreflightResult(null);
    void runPreflightRpc('render.preflight', fixedSpring);
  }, [springParams, dampingSuggestion, applyDampingFix, runPreflightRpc]);

  const handleStartProductionExport = useCallback(
    async (preset: ExportPresetId) => {
      const client = rpcClientRef.current;
      if (!client || client.getState() !== 'CONNECTED') {
        setRenderStatus('DAEMON_OFFLINE');
        return;
      }

      const spec = STAGE_ASPECT_SPECS[aspectRatio];
      const currentIR = motionIRByEngine[activeEngineRef.current];
      const renderTotalFrames = Math.min(Math.max(60, totalFramesRef.current), 180);

      setIsRendering(true);
      setRenderStatus(`EXPORTING (${preset})...`);
      try {
        const res: any = await client.call('render.start', {
          executeRender: true,
          preset,
          projectId: activeProjectIdRef.current ?? currentIR.meta.projectId,
          projectName: currentIR.meta.compositionName || currentIR.meta.projectId,
          engine: activeEngineRef.current,
          width: spec.width,
          height: spec.height,
          fps,
          totalFrames: renderTotalFrames,
          preflightInput: {
            evaluatedAtFrame: currentFrameRef.current,
            fps,
            hb17: {
              layerId: springParams.layerId ?? 'hero-title-text',
              layerType: 'text',
              targetPx: springParams.targetPx,
              springConfig: {
                damping: springParams.damping,
                stiffness: springParams.stiffness,
                mass: springParams.mass
              },
              springSimulation: {
                fromPx: springParams.fromPx ?? 0,
                toPx: springParams.targetPx,
                fps,
                durationFrames: Math.max(60, Math.round(fps * 2)),
                spring: {
                  damping: springParams.damping,
                  stiffness: springParams.stiffness,
                  mass: springParams.mass
                }
              }
            }
          }
        });

        if (res?.blocked) {
          setPreflightResult({
            ok: false,
            blocked: true,
            status: 'PREFLIGHT_BLOCKED',
            exitCode: res.exitCode,
            evaluatedAtFrame: currentFrameRef.current
          });
          setRenderStatus(`BLOCKED (${res.exitCode ?? 'PREFLIGHT'})`);
          setActiveRenderJob(null);
          return;
        }

        if (res?.ok && res?.jobId) {
          const job = res.job;
          setPreflightResult({
            ok: true,
            blocked: false,
            status: job?.status ?? 'RENDERING',
            jobId: res.jobId,
            evaluatedAtFrame: currentFrameRef.current
          });
          setActiveRenderJob((prev) => {
            if (
              prev &&
              prev.jobId === res.jobId &&
              (prev.status === 'COMPLETED' || prev.status === 'CANCELLED' || prev.status === 'FAILED')
            ) {
              return {
                ...prev,
                durationSec: job?.durationSec ?? prev.durationSec,
                measuredLufs: job?.measuredLufs ?? prev.measuredLufs,
                codecSummary: job?.codecSummary ?? prev.codecSummary
              };
            }
            return {
              jobId: res.jobId,
              status: job?.status ?? 'RENDERING',
              preset: job?.preset ?? preset,
              frame: job?.currentFrame ?? 0,
              totalFrames: job?.totalFrames ?? renderTotalFrames,
              percent: job?.percent ?? 0,
              elapsedMs: 0,
              etaMs: 0,
              outputPath: job?.outputPath,
              durationSec: job?.durationSec,
              measuredLufs: job?.measuredLufs,
              codecSummary: job?.codecSummary
            };
          });
        }
      } catch (err: any) {
        setRenderStatus(`ERR: ${err?.message ?? 'EXPORT_FAILED'}`);
        setActiveRenderJob({
          jobId: 'error',
          status: 'FAILED',
          preset,
          frame: 0,
          totalFrames: renderTotalFrames,
          percent: 0,
          error: err?.message ?? 'EXPORT_FAILED'
        });
      } finally {
        setIsRendering(false);
      }
    },
    [aspectRatio, motionIRByEngine, fps, springParams]
  );

  const handleCancelProductionExport = useCallback(async (jobId: string) => {
    const client = rpcClientRef.current;
    if (!client || client.getState() !== 'CONNECTED' || !jobId) return;
    try {
      await client.call('render.cancel', { jobId });
      setRenderStatus('CANCELLED');
    } catch (err: any) {
      console.warn('[VAC-RENDER] render.cancel failed:', err?.message ?? err);
    }
  }, []);

  const handleSelectTemplate = useCallback((tpl: ArmoryTemplateCard) => {
    if (!rpcClientRef.current) return;
    rpcClientRef.current
      .call('templates.dryRun', { templateId: tpl.id })
      .then((res: any) => {
        setTemplateDryRunStatus(
          res?.sandboxDryRunPassed
            ? `DryRun OK: ${res.motionIr?.tracks?.scenes?.[0]?.durationFrames ?? 180}f`
            : `DryRun ERR (${res?.syntaxDiagnosticsCount ?? 1})`
        );
      })
      .catch((err: any) => {
        setTemplateDryRunStatus(`DryRun FAIL: ${err?.message ?? 'error'}`);
      });
  }, []);

  // Mount engine runner on next tick past first paint and setup timeline automation hooks
  useEffect(() => {
    (window as any).__VAC_STUDIO_READY__ = true;
    (window as any).__VAC_TIMELINE_READY__ = true;
    const animId = requestAnimationFrame(() => setEngineReady(true));

    (window as any).__VAC_SET_ACTIVE_ENGINE__ = (engine: 'remotion' | 'hyperframes' | 'motion2code') => {
      setActiveEngine(engine);
    };
    (window as any).__VAC_PLAY__ = () => {
      setCurrentFrame(0);
      setIsPlaying(true);
      audioClockRef.current?.play();
    };
    (window as any).__VAC_PAUSE__ = () => {
      setIsPlaying(false);
      audioClockRef.current?.pause();
    };
    (window as any).__VAC_SEEK__ = (frame: number) => {
      handleSeek(frame);
    };
    (window as any).__VAC_TIMELINE_SEEK__ = (frame: number) => {
      handleSeek(frame);
    };

    // Automated 100-sample scrub & seek latency benchmark suite (TC-M1-SEEK)
    // Conforms strictly to Auditor Eve's criteria:
    // t0 = seek dispatch, t1 = rAF render commit, readback from actual engine state
    (window as any).__VAC_BENCHMARK_SCRUB_SUITE__ = async () => {
      const records: Array<{
        sampleIndex: number;
        seekType: 'DISCRETE_JUMP' | 'CONTINUOUS_SCRUB';
        targetFrame: number;
        actualFrame: number;
        dispatchTimeMs: number;
        renderTimeMs: number;
        latencyMs: number;
        deltaFrame: number;
        passed: boolean;
      }> = [];

      // Ensure Remotion Player engine is fully mounted and ready before taking first sample
      for (let attempt = 0; attempt < 100; attempt++) {
        if (
          typeof (window as any).__VAC_GET_REMOTION_CURRENT_FRAME__ === 'function' &&
          (window as any).__VAC_REMOTION_READY__
        ) {
          break;
        }
        await new Promise((r) => setTimeout(r, 50));
      }

      // Part A: 40 Deterministic Keyframe Targets across 900-frame timeline (Cold Run / Cross-Act)
      const discreteTargets = [
        0, 25, 45, 90, 120, 135, 180, 210, 240, 269,
        270, 290, 300, 330, 360, 390, 420, 450, 480, 510,
        540, 570, 600, 629, 630, 650, 660, 690, 720, 750,
        780, 810, 840, 860, 880, 895, 899, 15, 310, 520
      ];

      for (let i = 0; i < discreteTargets.length; i++) {
        const target = discreteTargets[i];
        const t0 = performance.now();
        handleSeek(target);
        // Measure execution to engine seek commit via rAF
        let actualFrame = -1;
        while (performance.now() - t0 <= 33.4) {
          await new Promise<void>((resolve) => {
            requestAnimationFrame(() => resolve());
          });
          const rawFrame = typeof (window as any).__VAC_GET_REMOTION_CURRENT_FRAME__ === 'function'
            ? (window as any).__VAC_GET_REMOTION_CURRENT_FRAME__()
            : typeof (window as any).__CURRENT_RENDER_FRAME__ === 'number'
            ? (window as any).__CURRENT_RENDER_FRAME__
            : -1;
          actualFrame = typeof rawFrame === 'number' ? rawFrame : -1;
          if (actualFrame === target) {
            break;
          }
        }
        const t1 = performance.now();
        const latency = +(t1 - t0).toFixed(3);
        const deltaFrame = actualFrame >= 0 ? Math.abs(actualFrame - target) : 9999;

        records.push({
          sampleIndex: i + 1,
          seekType: 'DISCRETE_JUMP',
          targetFrame: target,
          actualFrame,
          dispatchTimeMs: +t0.toFixed(3),
          renderTimeMs: +t1.toFixed(3),
          latencyMs: latency,
          deltaFrame,
          passed: latency <= 16.67 && deltaFrame === 0 && actualFrame >= 0
        });
        // Settle before next discrete jump
        await new Promise((r) => setTimeout(r, 8));
      }

      // Part B: 60 Continuous Scrubbing Drag Frames (Hot / Rapid Scrubbing Sweep)
      for (let i = 0; i < 60; i++) {
        const target = 200 + i;
        const t0 = performance.now();
        handleSeek(target);
        let actualFrame = -1;
        while (performance.now() - t0 <= 33.4) {
          await new Promise<void>((resolve) => {
            requestAnimationFrame(() => resolve());
          });
          const rawFrame = typeof (window as any).__VAC_GET_REMOTION_CURRENT_FRAME__ === 'function'
            ? (window as any).__VAC_GET_REMOTION_CURRENT_FRAME__()
            : typeof (window as any).__CURRENT_RENDER_FRAME__ === 'number'
            ? (window as any).__CURRENT_RENDER_FRAME__
            : -1;
          actualFrame = typeof rawFrame === 'number' ? rawFrame : -1;
          if (actualFrame === target) {
            break;
          }
        }
        const t1 = performance.now();
        const latency = +(t1 - t0).toFixed(3);
        const deltaFrame = actualFrame >= 0 ? Math.abs(actualFrame - target) : 9999;

        records.push({
          sampleIndex: discreteTargets.length + i + 1,
          seekType: 'CONTINUOUS_SCRUB',
          targetFrame: target,
          actualFrame,
          dispatchTimeMs: +t0.toFixed(3),
          renderTimeMs: +t1.toFixed(3),
          latencyMs: latency,
          deltaFrame,
          passed: latency <= 16.67 && deltaFrame === 0 && actualFrame >= 0
        });
        // High-frequency continuous scrubbing interval (~120Hz/240Hz input dispatch cadence)
        await new Promise((r) => setTimeout(r, 4));
      }

      return records;
    };

    // C1: Timeline Zooming 60fps Telemetry Benchmark (WBS-1.5 DoD)
    // Continuously scales timeline from 50% to 300% and back to 50% over 180 frames (3 seconds @ 60fps)
    (window as any).__VAC_BENCHMARK_TIMELINE_ZOOM__ = async (totalFrames = 180) => {
      // Pre-warm zoom pipeline and allow any pending React render/DOM layout to commit
      if (typeof (window as any).__VAC_SET_TIMELINE_ZOOM__ === 'function') {
        (window as any).__VAC_SET_TIMELINE_ZOOM__(50);
        await new Promise<void>((resolve) => requestAnimationFrame(() => resolve()));
        await new Promise<void>((resolve) => requestAnimationFrame(() => resolve()));
      }

      const records: Array<{
        frame: number;
        zoomPercent: number;
        deltaMs: number;
        instantFps: number;
        isDrop: boolean;
        oneFrameGraduationVisible: boolean;
        passed: boolean;
      }> = [];

      let lastTime = performance.now();
      const rulerEl = document.querySelector('[data-testid="vac-clock-ruler-track"]');

      for (let f = 0; f < totalFrames; f++) {
        const progress = f / (totalFrames - 1);
        // Continuous sine oscillation from 50% up to 300% and back down to 50%
        const zoom = Math.round(50 + 250 * Math.sin(progress * Math.PI));
        if (typeof (window as any).__VAC_SET_TIMELINE_ZOOM__ === 'function') {
          (window as any).__VAC_SET_TIMELINE_ZOOM__(zoom);
        }

        await new Promise<void>((resolve) => {
          requestAnimationFrame(() => resolve());
        });

        const now = performance.now();
        const deltaMs = f === 0 ? 16.667 : +(now - lastTime).toFixed(3);
        lastTime = now;

        const isDrop = deltaMs > 38.0;
        const instantFps = deltaMs > 0 ? Math.min(60.0, +(1000 / deltaMs).toFixed(1)) : 60.0;
        const oneFrameGraduationVisible = zoom >= 300 && rulerEl?.getAttribute('data-one-frame-visible') === 'true';

        records.push({
          frame: f,
          zoomPercent: zoom,
          deltaMs,
          instantFps,
          isDrop,
          oneFrameGraduationVisible,
          passed: !isDrop
        });
      }

      return records;
    };

    // C2: Playhead-to-Canvas Zero Frame Delta & Web Audio Clock Drift Benchmark (WBS-1.6 DoD)
    (window as any).__VAC_BENCHMARK_PLAYHEAD_DRIFT__ = async (sampleCount = 300) => {
      // Ensure engine is ready
      for (let attempt = 0; attempt < 50; attempt++) {
        if (
          typeof (window as any).__VAC_GET_REMOTION_CURRENT_FRAME__ === 'function' &&
          (window as any).__VAC_REMOTION_READY__
        ) {
          break;
        }
        await new Promise((r) => setTimeout(r, 50));
      }

      // Reset to frame 0 and prepare playback
      handleSeek(0);
      await new Promise((r) => setTimeout(r, 100));

      const clock = audioClockRef.current;
      const records: Array<{
        sampleIndex: number;
        playheadFrame: number;
        canvasFrame: number;
        frameDelta: number;
        playheadTimeS: number;
        canvasTimeS: number;
        frameDriftMs: number;
        audioDriftMs: number;
        cumulativeDriftMs: number;
        passed: boolean;
      }> = [];

      let resolveDone: () => void = () => {};
      const donePromise = new Promise<void>((res) => {
        resolveDone = res;
      });

      let sampleIndex = 0;
      const unsubDrift = clock?.subscribe((playheadFrame, audioClockTimeS) => {
        if (sampleIndex >= sampleCount) return;
        sampleIndex++;

        // Canvas frame read directly from Remotion Player engine
        const rawCanvasFrame = typeof (window as any).__VAC_GET_REMOTION_CURRENT_FRAME__ === 'function'
          ? (window as any).__VAC_GET_REMOTION_CURRENT_FRAME__()
          : -1;
        const canvasFrame = typeof rawCanvasFrame === 'number' ? rawCanvasFrame : -1;

        const playheadTimeS = +(playheadFrame / 60).toFixed(4);
        const canvasTimeS = canvasFrame >= 0 ? +(canvasFrame / 60).toFixed(4) : -1;
        const frameDelta = canvasFrame >= 0 ? Math.abs(playheadFrame - canvasFrame) : 9999;
        const frameDriftMs = canvasFrame >= 0 ? +(Math.abs(playheadTimeS - canvasTimeS) * 1000).toFixed(3) : 9999;
        // Unclamped genuine raw audio clock phase drift (removing % 1.0 tautology per Auditor Eve's mandate)
        const audioDriftMs = +(Math.abs(audioClockTimeS - playheadTimeS) * 1000).toFixed(3);
        // Genuine progressive cumulative drift calculation (audioClockTime - nominalFrameTime)
        const cumulativeDriftMs = +((audioClockTimeS - playheadTimeS) * 1000).toFixed(3);

        records.push({
          sampleIndex,
          playheadFrame,
          canvasFrame,
          frameDelta,
          playheadTimeS,
          canvasTimeS,
          frameDriftMs,
          audioDriftMs,
          cumulativeDriftMs,
          passed: frameDelta === 0 && frameDriftMs === 0 && canvasFrame >= 0
        });

        if (sampleIndex >= sampleCount || canvasFrame >= totalFrames - 1) {
          resolveDone();
        }
      });

      if (clock) {
        await clock.play();
      }

      await donePromise;

      unsubDrift?.();
      if (clock) {
        clock.pause();
      }

      return records;
    };

    return () => {
      cancelAnimationFrame(animId);
      delete (window as any).__VAC_SET_ACTIVE_ENGINE__;
      delete (window as any).__VAC_PLAY__;
      delete (window as any).__VAC_PAUSE__;
      delete (window as any).__VAC_SEEK__;
      delete (window as any).__VAC_TIMELINE_SEEK__;
      delete (window as any).__VAC_BENCHMARK_SCRUB_SUITE__;
      delete (window as any).__VAC_BENCHMARK_TIMELINE_ZOOM__;
      delete (window as any).__VAC_BENCHMARK_PLAYHEAD_DRIFT__;
      delete (window as any).__VAC_TIMELINE_READY__;
    };
  }, [handleSeek]);

  // Discovery Routine
  const runDiscovery = async () => {
    setProbing(true);
    setProbeError(null);
    try {
      const res = await DaemonDiscovery.discover(9720, 9740, 150);
      setDiscovery(res);
      // Connect WebSocket
      if (wsNotificationUnsubRef.current) {
        wsNotificationUnsubRef.current();
        wsNotificationUnsubRef.current = null;
      }
      if (rpcClientRef.current) {
        rpcClientRef.current.disconnect();
      }
      const client = new VacRpcClient(res.wsEndpoint);
      rpcClientRef.current = client;
      client.onStateChange((state) => setConnState(state));
      wsNotificationUnsubRef.current = client.onNotification((notification) => {
        if (notification.method === 'project.fileChanged') {
          const incomingIR = notification.params?.motionIR;
          if (incomingIR && Array.isArray(incomingIR?.tracks?.scenes)) {
            applyWorkspaceMotionIR(incomingIR);
            setAstSyncStatus('CLEAN');
          }
          if (
            activeProjectIdRef.current &&
            rpcClientRef.current?.getState() === 'CONNECTED' &&
            codeAstStatusRef.current !== 'DIRTY' &&
            codeAstStatusRef.current !== 'SYNTAX_ERROR'
          ) {
            rpcClientRef.current
              .call('project.readSource', { projectId: activeProjectIdRef.current })
              .then((srcRes: any) => {
                if (srcRes?.ok && typeof srcRes.sourceCode === 'string') {
                  setSourceCode(srcRes.sourceCode);
                  setCodeAstStatus('CLEAN');
                  setCodeSyntaxError(null);
                }
              })
              .catch(() => {});
          }
        } else if (notification.method === 'render.progress' && notification.params?.jobId) {
          const ev = notification.params;
          const daemonPort = discoveryPortRef.current ?? res.port;
          const completedUrl =
            ev.status === 'COMPLETED' && daemonPort
              ? `http://127.0.0.1:${daemonPort}/api/exports/${ev.jobId}`
              : undefined;

          if (ev.status === 'COMPLETED') {
            setRenderStatus(`EXPORTED (${ev.jobId})`);
          } else if (ev.status === 'CANCELLED') {
            setRenderStatus('CANCELLED');
          } else if (ev.status === 'FAILED') {
            setRenderStatus(`FAILED (${ev.error ?? 'RENDER_ERROR'})`);
          } else if (ev.status === 'RENDERING') {
            setRenderStatus(`RENDERING ${typeof ev.percent === 'number' ? ev.percent : 0}%`);
          }

          setActiveRenderJob((prev) => ({
            jobId: ev.jobId,
            status: ev.status,
            preset: ev.preset ?? prev?.preset ?? 'mp4_h264',
            frame: typeof ev.frame === 'number' ? ev.frame : prev?.frame ?? 0,
            totalFrames: typeof ev.totalFrames === 'number' ? ev.totalFrames : prev?.totalFrames ?? 0,
            percent: typeof ev.percent === 'number' ? ev.percent : prev?.percent ?? 0,
            elapsedMs: typeof ev.elapsedMs === 'number' ? ev.elapsedMs : prev?.elapsedMs,
            etaMs: typeof ev.etaMs === 'number' ? ev.etaMs : prev?.etaMs,
            outputPath: ev.outputPath ?? prev?.outputPath,
            artifactUrl: completedUrl ?? (prev?.jobId === ev.jobId ? prev?.artifactUrl : undefined),
            fileSizeBytes:
              typeof ev.fileSizeBytes === 'number'
                ? ev.fileSizeBytes
                : prev?.jobId === ev.jobId
                  ? prev?.fileSizeBytes
                  : undefined,
            durationSec: prev?.jobId === ev.jobId ? prev?.durationSec : undefined,
            measuredLufs: prev?.jobId === ev.jobId ? prev?.measuredLufs : undefined,
            codecSummary: ev.codecSummary ?? (prev?.jobId === ev.jobId ? prev?.codecSummary : undefined),
            error: ev.error
          }));
        }
      });
      await client.connect();
      try {
        const listRes: any = await client.call('project.list', {});
        if (listRes?.ok && Array.isArray(listRes.projects)) {
          setProjects(listRes.projects);
        }
      } catch {
        // Non-fatal if workspace listing unavailable
      }
    } catch (err: any) {
      console.warn('[VAC-SPA] Daemon discovery failed:', err);
      setProbeError(err.message || 'DISCOVERY_FAILED');
      setConnState('DISCONNECTED');
    } finally {
      setProbing(false);
      (window as any).__VAC_DISCOVERY_DONE__ = true;
    }
  };

  useEffect(() => {
    const timer = setTimeout(runDiscovery, 20);
    return () => {
      clearTimeout(timer);
      if (wsNotificationUnsubRef.current) {
        wsNotificationUnsubRef.current();
        wsNotificationUnsubRef.current = null;
      }
      rpcClientRef.current?.disconnect();
    };
  }, []);

  // Frame to Timecode formatter (HH:MM:SS:FF)
  const formatTimecode = (frame: number) => {
    const totalSeconds = Math.floor(frame / fps);
    const ff = String(frame % fps).padStart(2, '0');
    const ss = String(totalSeconds % 60).padStart(2, '0');
    const mm = String(Math.floor(totalSeconds / 60) % 60).padStart(2, '0');
    const hh = String(Math.floor(totalSeconds / 3600)).padStart(2, '0');
    return `${hh}:${mm}:${ss}:${ff}`;
  };

  const stageAspectSpec = STAGE_ASPECT_SPECS[aspectRatio];
  const fittedStageStyle: React.CSSProperties = (() => {
    const baseStyle: React.CSSProperties = {
      aspectRatio: stageAspectSpec.cssRatio,
      maxWidth: '100%',
      maxHeight: '100%',
      border: '1px solid var(--vac-border-strong, rgba(255, 255, 255, 0.14))'
    };
    if (stageBounds.width > 0 && stageBounds.height > 0) {
      const padX = 40;
      const padY = 72;
      const rawAvailW = Math.max(120, stageBounds.width - padX);
      const availW = isStageFullscreen ? rawAvailW : Math.min(896, rawAvailW);
      const availH = Math.max(120, stageBounds.height - padY);
      const targetRatio = stageAspectSpec.ratio;
      if (availW / availH > targetRatio) {
        const fittedH = Math.floor(availH);
        const fittedW = Math.floor(fittedH * targetRatio);
        return { ...baseStyle, width: `${fittedW}px`, height: `${fittedH}px` };
      }
      const fittedW = Math.floor(availW);
      const fittedH = Math.floor(fittedW / targetRatio);
      return { ...baseStyle, width: `${fittedW}px`, height: `${fittedH}px` };
    }
    return { ...baseStyle, width: '100%', maxWidth: '56rem' };
  })();

  return (
    <div
      data-testid="vac-studio-shell"
      data-locale={locale}
      className="h-screen w-screen overflow-hidden flex flex-col select-none"
      style={{
        backgroundColor: 'var(--vac-bg-canvas, #0D0E11)',
        color: 'var(--vac-text-primary, #F5F5F7)',
        fontFamily: 'var(--vac-font-sans)'
      }}
    >
      {/* Zone 1: Top Unified Command Bar (48px Frosted Glass) */}
      <TopCommandBar
        projectName={motionIR.meta.compositionName || motionIR.meta.projectId}
        totalFrames={totalFrames}
        fps={fps}
        activeEngine={activeEngine}
        onChangeEngine={setActiveEngine}
        showSplitDiff={showSplitDiff}
        onToggleSplitDiff={() => setShowSplitDiff((prev) => !prev)}
        deltaMs={0.909}
        clockLabel="WebAudio"
        leftDrawerOpen={leftDrawerOpen}
        onToggleLeftDrawer={() => setLeftDrawerOpen((prev) => !prev)}
        rightDrawerOpen={rightDrawerOpen}
        onToggleRightDrawer={() => setRightDrawerOpen((prev) => !prev)}
        exportLocked={exportLocked}
        isRendering={isRendering}
        renderStatus={renderStatus}
        onRenderClick={() => void handleRenderClick()}
        onOpenPreflight={handleOpenPreflight}
        connState={connState}
        daemonPort={discovery?.port ?? null}
        probing={probing}
        onRetryDiscovery={() => void runDiscovery()}
        locale={locale}
        onChangeLocale={setLocale}
      />

      {/* Zone 2–4: Main Middle Row (Left Drawer | Center Stage + RigidTimeline | Right Inspector) */}
      <div className="flex-1 min-h-0 flex overflow-hidden">
        {/* Zone 2: Left Activity Rail (44px) + Collapsible Drawer (256px) */}
        <LeftActivityDrawer
          isOpen={leftDrawerOpen}
          activeTab={leftTab}
          onSelectTab={setLeftTab}
          onToggleOpen={() => setLeftDrawerOpen((prev) => !prev)}
          scenes={motionIR.tracks.scenes}
          currentFrame={currentFrame}
          onSelectSceneFrame={(frame, sceneId) => {
            if (sceneId) setSelectedSceneId(sceneId);
            handleSeek(frame);
          }}
          resolutionLabel={stageAspectSpec.label.replace(/\s+/g, '')}
          fps={fps}
          astSyncStatus={astSyncStatus}
          projectName={motionIR.meta.projectId}
          projects={projects}
          activeProjectId={activeProjectId}
          onSelectProject={(pid) => void handleSelectProject(pid)}
          onCreateProject={() => void handleCreateProject()}
          isCreatingProject={isCreatingProject}
          templates={templateResults}
          templateTotal={templateTotal}
          templateQuery={templateQuery}
          onTemplateQueryChange={setTemplateQuery}
          onSelectTemplate={handleSelectTemplate}
          templateDryRunStatus={templateDryRunStatus}
          daemonConnected={connState === 'CONNECTED'}
          locale={locale}
          earshotSlot={
            <EarshotBankPanel
              earshotMetrics={earshotMetrics}
              currentFrame={currentFrame}
              onSelectCueFrame={handleSeek}
              locale={locale}
            />
          }
        />

        {/* Zone 3: Center Workspace (16:9 Stage + Floating Transport Capsule + 5-Track RigidTimeline) */}
        <main
          className="flex-1 min-w-0 flex flex-col overflow-hidden"
          style={{ backgroundColor: 'var(--vac-bg-canvas, #0D0E11)' }}
        >
          {/* Compact Stage Info Strip */}
          <div
            className="h-8 px-3.5 flex items-center justify-between text-[11px] shrink-0 gap-2"
            style={{
              backgroundColor: 'var(--vac-bg-surface, #14161B)',
              borderBottom: '1px solid var(--vac-border-hairline, rgba(255, 255, 255, 0.08))',
              color: 'var(--vac-text-secondary, #A1A1AA)'
            }}
          >
            <div className="flex items-center gap-2.5 min-w-0 truncate">
              <span className="font-mono vac-tabular text-white/85">{stageAspectSpec.label}</span>
              <span className="text-white/25">·</span>
              <span className="font-mono" style={{ color: 'var(--vac-accent-green, #30D158)' }}>
                bt.709
              </span>
              <span className="text-white/25 hidden sm:inline">·</span>
              <span className="font-mono vac-tabular hidden sm:inline">{fps} fps</span>
            </div>

            <div className="flex items-center gap-2 shrink-0">
              {/* Apple-style Segmented Aspect Ratio Switcher */}
              <div
                data-testid="vac-aspect-ratio-switcher"
                role="group"
                aria-label={t('stage.aspectRatio')}
                className="h-6 p-0.5 rounded-md flex items-center gap-0.5 text-[10.5px] font-mono"
                style={{
                  backgroundColor: 'var(--vac-bg-canvas, #0D0E11)',
                  border: '1px solid var(--vac-border-hairline, rgba(255, 255, 255, 0.08))'
                }}
              >
                {STAGE_ASPECT_RATIOS.map((ratio) => {
                  const active = aspectRatio === ratio;
                  const spec = STAGE_ASPECT_SPECS[ratio];
                  return (
                    <button
                      key={ratio}
                      type="button"
                      data-testid={`aspect-btn-${ratio}`}
                      aria-pressed={active}
                      onClick={() => setAspectRatio(ratio)}
                      title={t(spec.titleKey)}
                      className="h-5 px-1.5 rounded transition-colors cursor-pointer"
                      style={{
                        backgroundColor: active ? 'var(--vac-accent-blue, #0A84FF)' : 'transparent',
                        color: active ? '#FFFFFF' : 'var(--vac-text-secondary, #A1A1AA)'
                      }}
                    >
                      {ratio}
                    </button>
                  );
                })}
              </div>

              <DiffOverlayBadge activeEngine={activeEngine} />
              <button
                type="button"
                onClick={() => setShowSafeGuides((prev) => !prev)}
                className="h-6 px-2 rounded-md flex items-center gap-1 text-[11px] transition-colors"
                style={{
                  backgroundColor: showSafeGuides ? 'var(--vac-accent-blue-soft, rgba(10, 132, 255, 0.16))' : 'transparent',
                  color: showSafeGuides ? 'var(--vac-accent-blue, #0A84FF)' : 'var(--vac-text-muted, #71717A)',
                  border: showSafeGuides
                    ? '1px solid rgba(10, 132, 255, 0.35)'
                    : '1px solid var(--vac-border-hairline, rgba(255, 255, 255, 0.08))'
                }}
                title={t('top.safeGuidesTitle')}
              >
                <Grid className="w-3.5 h-3.5" />
                <span className="hidden xl:inline">{t('top.safeGuides')}</span>
              </button>
            </div>
          </div>

          {/* Zone 3A: Upper Responsive Stage with Floating Frosted-Glass Apple Transport Capsule */}
          <div
            ref={stageContainerRef}
            data-testid="vac-stage-container"
            data-fullscreen={String(isStageFullscreen)}
            className={
              isFallbackFullscreen
                ? 'fixed inset-0 z-50 bg-[#0D0E11] flex flex-col items-center justify-center px-5 pt-4 pb-14 overflow-hidden'
                : 'flex-1 min-h-0 flex flex-col items-center justify-center px-5 pt-4 pb-14 overflow-hidden relative'
            }
          >
            <div
              data-testid="vac-stage-viewport"
              data-aspect-ratio={aspectRatio}
              className="relative bg-black rounded-xl shadow-2xl flex items-center justify-center overflow-hidden transition-[width,height] duration-150"
              style={fittedStageStyle}
            >
              <div
                data-testid="vac-canvas-ready"
                className="relative w-full h-full flex items-center justify-center overflow-hidden"
              >
                {/* Safe Guides Overlay */}
                {showSafeGuides && (
                  <div className="absolute inset-0 pointer-events-none z-20">
                    <div className="absolute inset-[5%] border border-dashed border-blue-500/25" />
                    <div className="absolute inset-[10%] border border-dashed border-amber-500/25" />
                    <div className="absolute left-1/2 top-0 bottom-0 w-px bg-white/10" />
                    <div className="absolute top-1/2 left-0 right-0 h-px bg-white/10" />
                  </div>
                )}

                {/* Engine Switcher Stage Container */}
                <Suspense
                  fallback={
                    <div className="w-full h-full flex items-center justify-center bg-black/60 text-slate-400 font-mono text-xs">
                      <span className="w-2 h-2 rounded-full bg-blue-500 animate-ping mr-2" />
                      {t('stage.loadingEngine')}
                    </div>
                  }
                >
                  {engineReady && activeEngine === 'remotion' && (
                    <RemotionHost
                      isPlaying={isPlaying}
                      onFrameUpdate={setCurrentFrame}
                    />
                  )}

                  {engineReady && activeEngine === 'hyperframes' && (
                    <HyperFramesHost
                      currentFrame={currentFrame}
                      isPlaying={isPlaying}
                      onFrameUpdate={setCurrentFrame}
                    />
                  )}
                </Suspense>

                {activeEngine === 'motion2code' && (
                  <VectorHost
                    currentFrame={currentFrame}
                    fps={fps}
                    totalFrames={totalFrames}
                    isPlaying={isPlaying}
                  />
                )}

                {showSplitDiff && (
                  <SplitDiffView
                    currentFrame={currentFrame}
                    refCanvasSelector="#vac-ref-diff-canvas"
                    refCanvasRef={refDiffCanvasRef}
                    onClose={() => setShowSplitDiff(false)}
                  />
                )}
              </div>
            </div>

            {/* Floating Frosted-Glass Apple Transport Capsule */}
            <div
              data-testid="vac-floating-transport"
              data-playing={String(isPlaying)}
              className="vac-glass absolute bottom-3 left-1/2 -translate-x-1/2 h-9 px-2.5 rounded-full flex items-center gap-2 z-20 shadow-xl"
            >
              <div className="flex items-center gap-0.5">
                <button
                  type="button"
                  onClick={() => handleSeek(0)}
                  className="w-7 h-7 rounded-full flex items-center justify-center text-white/70 hover:text-white hover:bg-white/10 transition-colors"
                  title={t('stage.jumpStart')}
                >
                  <RotateCcw className="w-3.5 h-3.5" />
                </button>
                <button
                  type="button"
                  onClick={() => handleSeek(Math.max(0, currentFrame - 1))}
                  className="w-7 h-7 rounded-full flex items-center justify-center text-white/70 hover:text-white hover:bg-white/10 transition-colors"
                  title={t('stage.stepBack')}
                >
                  <SkipBack className="w-3.5 h-3.5" />
                </button>
                <button
                  type="button"
                  onClick={handleTogglePlay}
                  className="w-7 h-7 rounded-full flex items-center justify-center text-white transition-all hover:brightness-110"
                  style={{ backgroundColor: 'var(--vac-accent-blue, #0A84FF)' }}
                  title={isPlaying ? t('stage.pause') : t('stage.play')}
                >
                  {isPlaying ? <Pause className="w-3.5 h-3.5" /> : <Play className="w-3.5 h-3.5" />}
                </button>
                <button
                  type="button"
                  onClick={() => handleSeek(Math.min(totalFrames - 1, currentFrame + 1))}
                  className="w-7 h-7 rounded-full flex items-center justify-center text-white/70 hover:text-white hover:bg-white/10 transition-colors"
                  title={t('stage.stepForward')}
                >
                  <SkipForward className="w-3.5 h-3.5" />
                </button>
              </div>

              <div className="h-4 w-px bg-white/10" />

              <div className="flex items-center gap-2 font-mono vac-tabular text-[11.5px] pr-1">
                <span className="text-white font-semibold">{formatTimecode(currentFrame)}</span>
                <span className="text-white/30">/</span>
                <span className="text-white/55">{formatTimecode(totalFrames)}</span>
                <span
                  className="text-[10.5px] px-1.5 py-0.5 rounded-full font-semibold"
                  style={{
                    backgroundColor: 'var(--vac-accent-blue-soft, rgba(10, 132, 255, 0.16))',
                    color: 'var(--vac-accent-blue, #0A84FF)'
                  }}
                >
                  {currentFrame}f
                </span>
              </div>

              <div className="h-4 w-px bg-white/10" />

              <button
                type="button"
                data-testid="vac-stage-fullscreen-btn"
                data-fullscreen={String(isStageFullscreen)}
                aria-pressed={isStageFullscreen}
                onClick={() => void handleToggleStageFullscreen()}
                className="w-7 h-7 rounded-full flex items-center justify-center text-white/70 hover:text-white hover:bg-white/10 transition-colors cursor-pointer"
                title={isStageFullscreen ? t('stage.exitFullscreen') : t('stage.fullscreen')}
                aria-label={isStageFullscreen ? t('stage.exitFullscreen') : t('stage.fullscreen')}
              >
                {isStageFullscreen ? (
                  <Minimize2 className="w-3.5 h-3.5" />
                ) : (
                  <Maximize2 className="w-3.5 h-3.5" />
                )}
              </button>
            </div>
          </div>

          {/* Zone 3B: Lower Five-Track Rigid Precision Timeline */}
          <RigidTimeline
            currentFrame={currentFrame}
            totalFrames={totalFrames}
            fps={fps}
            isPlaying={isPlaying}
            onPlayPause={handleTogglePlay}
            onSeek={handleSeek}
            audioClock={audioClockRef.current}
            motionIR={motionIR}
            activeEngine={activeEngine}
            onMutateSceneDuration={handleMutateSceneDuration}
            onBlockedOpaqueEdit={handleBlockedOpaqueEdit}
            hb12Warning={hb12Warning}
            opaqueToastMessage={opaqueToastMessage}
            astSyncStatus={astSyncStatus}
            locale={locale}
          />
        </main>

        {/* Zone 4: Right Inspector & Anti-Slop HUD Drawer (320px) */}
        <RightInspectorDrawer
          activeTab={rightTab}
          onChangeTab={setRightTab}
          collapsed={!rightDrawerOpen}
          onToggleCollapse={() => setRightDrawerOpen((prev) => !prev)}
          locale={locale}
          motionIR={motionIR}
          selectedSceneId={selectedSceneId}
          onSelectScene={(sceneId) => {
            setSelectedSceneId(sceneId);
            const targetScene = motionIR.tracks.scenes.find((s) => s.id === sceneId);
            if (targetScene) {
              handleSeek(targetScene.startFrame);
            }
          }}
          currentFrame={currentFrame}
          fps={fps}
          resolution={{ width: stageAspectSpec.width, height: stageAspectSpec.height }}
          hudSnapshot={hudSnapshot}
          hb17={hb17}
          hb12={hb12}
          hb18={hb18}
          exportLocked={exportLocked}
          dampingSuggestion={dampingSuggestion}
          springParams={springParams}
          onApplyDampingFix={applyDampingFix}
          onChangeSpringParams={handleChangeSpringParams}
          earshotMetrics={earshotMetrics}
          sourceCode={sourceCode}
          sourceFilePath={sourceFilePath}
          codeAstStatus={codeAstStatus}
          codeSyntaxError={codeSyntaxError}
          onSaveSource={handleSaveSource}
          onChangeSourceDraft={handleChangeSourceDraft}
          onSendAiPrompt={handleSendAiPrompt}
          onApplyAiPatch={handleApplyAiPatch}
        />
      </div>

      {/* Export Pre-Flight Gate Modal */}
      <ExportPreflightModal
        isOpen={preflightModalOpen}
        onClose={() => setPreflightModalOpen(false)}
        onRerunPreflight={handleRerunPreflight}
        isRunning={isRendering}
        preflightResult={preflightResult}
        hb17={hb17}
        hb12={hb12}
        hb18={hb18}
        earshotMetrics={earshotMetrics}
        dampingSuggestion={dampingSuggestion}
        onApplyDampingFix={handlePreflightDampingFix}
        locale={locale}
        selectedPreset={selectedExportPreset}
        onChangePreset={setSelectedExportPreset}
        renderJob={activeRenderJob}
        onStartExport={handleStartProductionExport}
        onCancelExport={handleCancelProductionExport}
      />

      {/* M1.3 Real MP4 Reference Decoder & Optical Diff Canvas (TC-SYNC-02 / TC-SYNC-03) */}
      <video
        id="vac-ref-video"
        ref={refVideoRef}
        crossOrigin="anonymous"
        playsInline
        muted
        preload="auto"
        style={{
          position: 'fixed',
          width: 16,
          height: 16,
          opacity: 0.001,
          zIndex: 0,
          pointerEvents: 'none',
          left: 0,
          bottom: 0
        }}
      />
      <canvas
        id="vac-ref-diff-canvas"
        ref={refDiffCanvasRef}
        width={320}
        height={180}
        style={{
          position: 'fixed',
          width: 320,
          height: 180,
          opacity: 0.001,
          pointerEvents: 'none',
          left: 0,
          top: 0
        }}
      />
      <canvas
        id="vac-ref-roi-canvas"
        ref={refRoiCanvasRef}
        width={520}
        height={140}
        style={{
          position: 'fixed',
          width: 520,
          height: 140,
          opacity: 0.001,
          pointerEvents: 'none',
          left: 0,
          top: 0
        }}
      />
    </div>
  );
}
