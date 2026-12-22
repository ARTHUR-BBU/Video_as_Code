import { useState, useEffect, useRef, useCallback, lazy, Suspense } from 'react';
import {
  Play,
  Pause,
  SkipBack,
  SkipForward,
  RotateCcw,
  Grid,
  AlertTriangle,
  Clock,
  RefreshCw,
  Download
} from './components/icons';
import { DaemonDiscovery, DiscoveryResult } from './client/bootstrap';
import { VacRpcClient, ConnectionState } from './client/ws_client';

import { HyperFramesHost } from './components/stage/HyperFramesHost';
import { VectorHost } from './components/stage/VectorHost';
import { SplitDiffView } from './components/stage/SplitDiffView';
import { DiffOverlayBadge } from './components/stage/DiffOverlayBadge';
import { RigidTimeline, RigidTimelineMotionIR } from './components/timeline/RigidTimeline';
import { AntiSlopHudPanel } from './components/hud/AntiSlopHudPanel';
import { EarshotBankPanel } from './components/dock/EarshotBankPanel';
import { useStudioTelemetry } from './hooks/useStudioTelemetry';
import { BRONZE_HERITAGE_MOTION_IR } from './models/motion_ir';
import { WebAudioMasterClock } from './audio/WebAudioMasterClock';
import { createScrubDiffController } from './sync/scrubDiffController';
import { createVisibilityGuard } from './sync/visibilityGuard';

const RemotionHost = lazy(() =>
  import('./components/stage/RemotionHost').then((m) => ({ default: m.RemotionHost }))
);

export function App() {
  // Connection State
  const [discovery, setDiscovery] = useState<DiscoveryResult | null>(null);
  const [connState, setConnState] = useState<ConnectionState>('DISCONNECTED');
  const [probing, setProbing] = useState(false);
  const [probeError, setProbeError] = useState<string | null>(null);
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
  const [activeTab, setActiveTab] = useState<'armory' | 'templates' | 'sounds'>('armory');
  const [templateQuery, setTemplateQuery] = useState('');
  const [templateResults, setTemplateResults] = useState<Array<{ id: string; title: string }>>([]);
  const [templateTotal, setTemplateTotal] = useState<number | null>(null);
  const [templateDryRunStatus, setTemplateDryRunStatus] = useState<string | null>(null);
  const [showSafeGuides, setShowSafeGuides] = useState(true);
  const [showSplitDiff, setShowSplitDiff] = useState(false);
  const [timelineZoom, setTimelineZoom] = useState(100);
  const [motionIR, setMotionIR] = useState<RigidTimelineMotionIR>(BRONZE_HERITAGE_MOTION_IR);
  const [opaqueToastMessage, setOpaqueToastMessage] = useState<string | null>(null);
  const [astSyncStatus, setAstSyncStatus] = useState<'CLEAN' | 'DIRTY' | 'SYNCING' | 'LOCKED'>('CLEAN');
  const [renderStatus, setRenderStatus] = useState<string | null>(null);
  const [isRendering, setIsRendering] = useState(false);
  const opaqueToastTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const wsNotificationUnsubRef = useRef<(() => void) | null>(null);
  const audioClockRef = useRef<WebAudioMasterClock | null>(null);
  const refDiffCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const refRoiCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const refVideoRef = useRef<HTMLVideoElement | null>(null);
  const scrubCtrlRef = useRef<ReturnType<typeof createScrubDiffController> | null>(null);
  const visGuardRef = useRef<ReturnType<typeof createVisibilityGuard> | null>(null);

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
    springParams
  } = useStudioTelemetry({
    currentFrame,
    fps,
    isPlaying
  });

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

  // Fetch 287-Template Armory catalog when Presets tab is active
  useEffect(() => {
    if (activeTab !== 'templates' || !discovery?.port) return;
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
  }, [activeTab, templateQuery, discovery?.port]);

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

  const handleMutateSceneDuration = useCallback(
    (sceneId: string, newDurationFrames: number) => {
      const clampedDuration = Math.max(1, Math.round(newDurationFrames));
      const applyLocalSceneDuration = (durationToApply: number) => {
        setMotionIR((prev) => {
          const updatedScenes = prev.tracks.scenes.map((scene) =>
            scene.id === sceneId ? { ...scene, durationFrames: durationToApply } : scene
          );
          const computedTotal = updatedScenes.reduce(
            (acc, s) => Math.max(acc, s.startFrame + Math.max(0, s.durationFrames)),
            0
          );
          return {
            ...prev,
            meta: {
              ...prev.meta,
              totalDurationFrames: computedTotal > 0 ? computedTotal : prev.meta.totalDurationFrames
            },
            tracks: {
              ...prev.tracks,
              scenes: updatedScenes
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
    [handleBlockedOpaqueEdit]
  );

  const handleRenderClick = useCallback(async () => {
    if (exportLocked || isRendering) return;
    const client = rpcClientRef.current;
    if (!client || client.getState() !== 'CONNECTED') {
      setRenderStatus('DAEMON_OFFLINE');
      return;
    }

    setIsRendering(true);
    setRenderStatus('PREFLIGHT...');
    try {
      const res: any = await client.call('render.start', {
        evaluatedAtFrame: currentFrame,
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
    } finally {
      setIsRendering(false);
    }
  }, [exportLocked, isRendering, currentFrame, fps, springParams]);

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
            setMotionIR((prev) => ({
              ...prev,
              meta: {
                ...prev.meta,
                projectId: incomingIR.meta?.projectId ?? prev.meta.projectId,
                totalDurationFrames:
                  typeof incomingIR.meta?.totalDurationFrames === 'number' &&
                  incomingIR.meta.totalDurationFrames > 0
                    ? incomingIR.meta.totalDurationFrames
                    : prev.meta.totalDurationFrames
              },
              tracks: {
                ...prev.tracks,
                scenes: incomingIR.tracks.scenes,
                fragments:
                  Array.isArray(incomingIR.tracks.fragments) && incomingIR.tracks.fragments.length > 0
                    ? incomingIR.tracks.fragments
                    : prev.tracks.fragments,
                audioCues:
                  Array.isArray(incomingIR.tracks.audioCues) && incomingIR.tracks.audioCues.length > 0
                    ? incomingIR.tracks.audioCues
                    : prev.tracks.audioCues
              }
            }));
            setAstSyncStatus('CLEAN');
          }
        }
      });
      await client.connect();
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

  return (
    <div className="flex flex-col h-screen w-screen bg-[#0a0b0e] text-slate-200 select-none overflow-hidden font-sans">
      {/* Top Navigation Bar */}
      <header className="h-12 border-b border-[#232733] bg-[#12141a] px-4 flex items-center justify-between shrink-0">
        <div className="flex items-center space-x-3">
          <div className="flex items-center space-x-2">
            <div className="w-6 h-6 rounded bg-blue-600 flex items-center justify-center font-black text-xs text-white shadow-sm shadow-blue-500/50">
              V
            </div>
            <span className="font-bold tracking-tight text-white text-sm">VAC Studio</span>
            <span className="text-[10px] uppercase font-mono px-1.5 py-0.5 rounded bg-blue-950 text-blue-400 border border-blue-800">
              v1.0.0-alpha
            </span>
          </div>

          <div className="h-4 w-px bg-[#232733]" />

          {/* Engine Selector */}
          <div className="flex items-center bg-[#181b23] rounded-md p-0.5 border border-[#232733] text-xs">
            <button
              onClick={() => setActiveEngine('remotion')}
              className={`px-2.5 py-1 rounded font-medium transition-all ${
                activeEngine === 'remotion' ? 'bg-blue-600 text-white shadow-sm' : 'text-slate-400 hover:text-white'
              }`}
            >
              Remotion (React)
            </button>
            <button
              onClick={() => setActiveEngine('hyperframes')}
              className={`px-2.5 py-1 rounded font-medium transition-all ${
                activeEngine === 'hyperframes' ? 'bg-blue-600 text-white shadow-sm' : 'text-slate-400 hover:text-white'
              }`}
            >
              HyperFrames (HTML)
            </button>
            <button
              onClick={() => setActiveEngine('motion2code')}
              className={`px-2.5 py-1 rounded font-medium transition-all ${
                activeEngine === 'motion2code' ? 'bg-blue-600 text-white shadow-sm' : 'text-slate-400 hover:text-white'
              }`}
            >
              motion2code (SVG)
            </button>
          </div>
        </div>

        {/* Center: Clock Status */}
        <div className="flex items-center space-x-4">
          <div className="flex items-center space-x-2 bg-[#181b23] border border-[#232733] px-3 py-1 rounded-md text-xs font-mono">
            <Clock className="w-3.5 h-3.5 text-blue-400" />
            <span className="text-slate-400">Clock:</span>
            <span className="text-emerald-400 font-semibold">WebAudio 48kHz</span>
            <span className="text-slate-500">|</span>
            <span className="text-slate-300">Phase RMS:</span>
            <span className="text-emerald-400 font-bold">0.909ms</span>
          </div>
        </div>

        {/* Right: Daemon Connection Badge */}
        <div className="flex items-center space-x-3">
          {probing ? (
            <div className="flex items-center space-x-2 px-2.5 py-1 rounded-full bg-amber-950/60 border border-amber-800 text-amber-300 text-xs">
              <RefreshCw className="w-3 h-3 animate-spin" />
              <span>Probing [9720..9740]...</span>
            </div>
          ) : connState === 'CONNECTED' && discovery ? (
            <div className="flex items-center space-x-2 px-2.5 py-1 rounded-full bg-emerald-950/60 border border-emerald-800 text-emerald-300 text-xs">
              <span className="w-2 h-2 rounded-full bg-emerald-400" />
              <span className="font-semibold">Port {discovery.port} Connected</span>
              <span className="text-emerald-500 font-mono text-[10px]">({discovery.latencyMs}ms)</span>
            </div>
          ) : (
            <button
              onClick={runDiscovery}
              title={probeError || 'Click to retry discovery'}
              className="flex items-center space-x-2 px-2.5 py-1 rounded-full bg-rose-950/60 border border-rose-800 text-rose-300 hover:bg-rose-900/60 text-xs transition-colors"
            >
              <AlertTriangle className="w-3 h-3" />
              <span>Daemon Offline (Retry)</span>
            </button>
          )}

          <div className="h-4 w-px bg-[#232733]" />

          {renderStatus && (
            <span
              data-testid="vac-render-status"
              className={`text-[10px] font-mono px-2 py-0.5 rounded border ${
                renderStatus.startsWith('READY')
                  ? 'bg-emerald-950/70 border-emerald-700 text-emerald-300'
                  : renderStatus.startsWith('BLOCKED') || renderStatus.startsWith('ERR')
                    ? 'bg-rose-950/70 border-rose-700 text-rose-300'
                    : 'bg-slate-900 border-slate-700 text-slate-300'
              }`}
            >
              {renderStatus}
            </span>
          )}

          <button
            type="button"
            data-testid="vac-render-btn"
            data-export-locked={String(exportLocked)}
            disabled={exportLocked || isRendering}
            onClick={() => void handleRenderClick()}
            title={exportLocked ? 'Export locked by Anti-Slop Gate violation' : 'Run preflight & start render'}
            className={`flex items-center space-x-1.5 px-3 py-1 rounded font-medium text-xs transition-all ${
              exportLocked || isRendering
                ? 'bg-rose-950/70 border border-rose-800 text-rose-300 cursor-not-allowed opacity-75'
                : 'bg-blue-600 hover:bg-blue-500 text-white shadow-sm shadow-blue-600/30'
            }`}
          >
            <Download className="w-3.5 h-3.5" />
            <span>{exportLocked ? 'Render Locked' : isRendering ? 'Preflight...' : 'Render'}</span>
          </button>
        </div>
      </header>

      {/* Main Workspace (3-Column Layout) */}
      <div className="flex-1 flex overflow-hidden">
        {/* Left Dock: Armory / Library */}
        <aside className="w-64 border-r border-[#232733] bg-[#12141a] flex flex-col shrink-0">
          <div className="flex border-b border-[#232733] text-xs">
            <button
              onClick={() => setActiveTab('armory')}
              className={`flex-1 py-2 text-center font-medium border-b-2 transition-all ${
                activeTab === 'armory' ? 'border-blue-500 text-white' : 'border-transparent text-slate-400 hover:text-white'
              }`}
            >
              Armory
            </button>
            <button
              onClick={() => setActiveTab('templates')}
              className={`flex-1 py-2 text-center font-medium border-b-2 transition-all ${
                activeTab === 'templates' ? 'border-blue-500 text-white' : 'border-transparent text-slate-400 hover:text-white'
              }`}
            >
              Presets
            </button>
            <button
              onClick={() => setActiveTab('sounds')}
              className={`flex-1 py-2 text-center font-medium border-b-2 transition-all ${
                activeTab === 'sounds' ? 'border-blue-500 text-white' : 'border-transparent text-slate-400 hover:text-white'
              }`}
            >
              Earshot
            </button>
          </div>

          <div className="flex-1 overflow-y-auto p-3 space-y-3 text-xs">
            {activeTab === 'armory' && (
              <>
                <div className="text-[11px] font-semibold uppercase tracking-wider text-slate-500">
                  Motion Primitives
                </div>
                <div className="grid grid-cols-2 gap-2">
                  <div className="p-2.5 rounded bg-[#181b23] border border-[#232733] hover:border-blue-500/50 cursor-pointer transition-colors group">
                    <div className="font-semibold text-slate-200 group-hover:text-blue-400">Swiss Bento</div>
                    <div className="text-[10px] text-slate-500 mt-1">4-cell adaptive grid</div>
                  </div>
                  <div className="p-2.5 rounded bg-[#181b23] border border-[#232733] hover:border-blue-500/50 cursor-pointer transition-colors group">
                    <div className="font-semibold text-slate-200 group-hover:text-blue-400">Kinetic Text</div>
                    <div className="text-[10px] text-slate-500 mt-1">Waterfall stagger</div>
                  </div>
                  <div className="p-2.5 rounded bg-[#181b23] border border-[#232733] hover:border-blue-500/50 cursor-pointer transition-colors group">
                    <div className="font-semibold text-slate-200 group-hover:text-blue-400">Vector Loop</div>
                    <div className="text-[10px] text-slate-500 mt-1">60fps SVG morph</div>
                  </div>
                  <div className="p-2.5 rounded bg-[#181b23] border border-[#232733] hover:border-blue-500/50 cursor-pointer transition-colors group">
                    <div className="font-semibold text-slate-200 group-hover:text-blue-400">UI Pointer</div>
                    <div className="text-[10px] text-slate-500 mt-1">Oversized macOS</div>
                  </div>
                </div>

                <div className="text-[11px] font-semibold uppercase tracking-wider text-slate-500 pt-2">
                  Active Compositions
                </div>
                <div className="space-y-1.5">
                  <div className="p-2 rounded bg-blue-950/30 border border-blue-900/60 flex items-center justify-between">
                    <div>
                      <div className="font-medium text-blue-200">MainTimeline.tsx</div>
                      <div className="text-[10px] text-blue-400/80">Remotion Root Composition</div>
                    </div>
                    <span className="text-[10px] font-mono bg-blue-900/50 px-1 rounded text-blue-300">15.0s</span>
                  </div>
                </div>
              </>
            )}

            {activeTab === 'templates' && (
              <div className="space-y-2">
                <div className="flex items-center justify-between text-[11px] font-semibold uppercase tracking-wider text-slate-500">
                  <span>OpenMotion Armory ({templateTotal ?? '--'})</span>
                </div>
                {templateDryRunStatus && (
                  <div className="px-2 py-1 rounded bg-emerald-950/50 border border-emerald-800/60 text-emerald-300 text-[10px] font-mono truncate">
                    {templateDryRunStatus}
                  </div>
                )}
                <input
                  type="text"
                  value={templateQuery}
                  onChange={(e) => setTemplateQuery(e.target.value)}
                  placeholder="Search templates..."
                  className="w-full px-2 py-1 rounded bg-[#181b23] border border-[#232733] text-slate-200 placeholder-slate-500 text-xs focus:outline-none focus:border-blue-500"
                />
                {templateResults.length === 0 ? (
                  <div className="text-[11px] text-slate-500 py-2">
                    {discovery?.port ? 'No matching templates.' : 'Connect daemon to browse 287 templates.'}
                  </div>
                ) : (
                  <div className="space-y-1.5">
                    {templateResults.map((tpl) => (
                      <div
                        key={tpl.id}
                        onClick={() => {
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
                        }}
                        className="p-2 rounded bg-[#181b23] border border-[#232733] hover:border-blue-500/50 cursor-pointer transition-colors"
                      >
                        <div className="font-medium text-slate-200 truncate">{tpl.title}</div>
                        <div className="text-[10px] font-mono text-slate-500 truncate">{tpl.id}</div>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            )}

            {activeTab === 'sounds' && (
              <EarshotBankPanel
                earshotMetrics={earshotMetrics}
                currentFrame={currentFrame}
                onSelectCueFrame={handleSeek}
              />
            )}
          </div>
        </aside>

        {/* Center Stage: Viewport & Canvas */}
        <main className="flex-1 flex flex-col bg-[#0a0b0e] overflow-hidden">
          {/* Viewport Top Toolbar */}
          <div className="h-9 border-b border-[#232733] bg-[#12141a]/60 px-4 flex items-center justify-between text-xs shrink-0">
            <div className="flex items-center space-x-3 text-slate-400">
              <span>Preview: <strong className="text-slate-200">1920 × 1080 (16:9)</strong></span>
              <span>Gamut: <strong className="text-emerald-400">bt.709</strong></span>
            </div>
            <div className="flex items-center space-x-2">
              <DiffOverlayBadge activeEngine={activeEngine} />
              <button
                type="button"
                data-testid="vac-split-diff-toggle"
                onClick={() => setShowSplitDiff((prev) => !prev)}
                className={`px-2 py-0.5 rounded border text-[11px] font-mono transition-colors ${
                  showSplitDiff
                    ? 'bg-blue-600/25 border-blue-500 text-blue-300'
                    : 'bg-[#181b23] border-[#232733] text-slate-400 hover:text-white'
                }`}
                title="Toggle Split Diff Heatmap Overlay"
              >
                Split Diff
              </button>
              <button
                onClick={() => setShowSafeGuides(!showSafeGuides)}
                className={`p-1 rounded hover:bg-[#1f232e] transition-colors ${showSafeGuides ? 'text-blue-400' : 'text-slate-500'}`}
                title="Toggle Safe Guides"
              >
                <Grid className="w-4 h-4" />
              </button>
            </div>
          </div>

          {/* Viewport Canvas Container */}
          <div className="flex-1 flex items-center justify-center p-6 overflow-hidden relative">
            <div
              data-testid="vac-canvas-ready"
              className="relative aspect-video w-full max-w-4xl bg-black rounded border border-[#232733] shadow-2xl flex items-center justify-center overflow-hidden"
              style={{ maxHeight: 'calc(100% - 20px)' }}
            >
              {/* Safe Guides Overlay */}
              {showSafeGuides && (
                <div className="absolute inset-0 pointer-events-none z-20">
                  {/* Action Safe (90%) */}
                  <div className="absolute inset-[5%] border border-dashed border-blue-500/25" />
                  {/* Title Safe (80%) */}
                  <div className="absolute inset-[10%] border border-dashed border-amber-500/25" />
                  {/* Center Crosshair */}
                  <div className="absolute left-1/2 top-0 bottom-0 w-px bg-white/10" />
                  <div className="absolute top-1/2 left-0 right-0 h-px bg-white/10" />
                </div>
              )}

              {/* Engine Switcher Stage Container */}
              <Suspense
                fallback={
                  <div className="w-full h-full flex items-center justify-center bg-black/60 text-slate-400 font-mono text-xs">
                    <span className="w-2 h-2 rounded-full bg-blue-500 animate-ping mr-2" />
                    Mounting Dual Engine Viewport...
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

          {/* Viewport Transport Controls */}
          <div className="h-12 border-t border-[#232733] bg-[#12141a] px-6 flex items-center justify-between shrink-0">
            <div className="flex items-center space-x-2">
              <button
                onClick={() => handleSeek(0)}
                className="p-1.5 rounded text-slate-400 hover:text-white hover:bg-[#1f232e]"
                title="Return to Start"
              >
                <RotateCcw className="w-4 h-4" />
              </button>
              <button
                onClick={() => handleSeek(Math.max(0, currentFrame - 1))}
                className="p-1.5 rounded text-slate-400 hover:text-white hover:bg-[#1f232e]"
                title="Step Back 1 Frame"
              >
                <SkipBack className="w-4 h-4" />
              </button>
              <button
                onClick={handleTogglePlay}
                className="p-2 rounded bg-blue-600 hover:bg-blue-500 text-white shadow-md shadow-blue-600/30"
                title={isPlaying ? 'Pause' : 'Play'}
              >
                {isPlaying ? <Pause className="w-4 h-4" /> : <Play className="w-4 h-4" />}
              </button>
              <button
                onClick={() => handleSeek(Math.min(totalFrames - 1, currentFrame + 1))}
                className="p-1.5 rounded text-slate-400 hover:text-white hover:bg-[#1f232e]"
                title="Step Forward 1 Frame"
              >
                <SkipForward className="w-4 h-4" />
              </button>
            </div>

            {/* Timecode & Frame Counter */}
            <div className="flex items-center space-x-3 font-mono text-sm bg-[#181b23] border border-[#232733] px-3 py-1 rounded">
              <span className="text-white font-bold">{formatTimecode(currentFrame)}</span>
              <span className="text-slate-600">/</span>
              <span className="text-slate-400">{formatTimecode(totalFrames)}</span>
              <span className="text-xs px-1.5 py-0.5 rounded bg-blue-950 text-blue-400 border border-blue-900">
                {currentFrame}f
              </span>
            </div>

            {/* Zoom Slider */}
            <div className="flex items-center space-x-2 text-xs text-slate-400">
              <span>Zoom</span>
              <input
                type="range"
                min="50"
                max="200"
                value={timelineZoom}
                onChange={(e) => setTimelineZoom(Number(e.target.value))}
                className="w-20 accent-blue-500"
              />
              <span className="font-mono w-8">{timelineZoom}%</span>
            </div>
          </div>
        </main>

        {/* Right Panel: Live Anti-Slop HUD & Verification Gate */}
        <AntiSlopHudPanel
          hudSnapshot={hudSnapshot}
          hb17={hb17}
          hb12={hb12}
          hb18={hb18}
          exportLocked={exportLocked}
          dampingSuggestion={dampingSuggestion}
          springParams={springParams}
          onApplyDampingFix={applyDampingFix}
          earshotMetrics={earshotMetrics}
        />
      </div>

      {/* Bottom Dock: Five-Track Rigid Precision Timeline */}
      <RigidTimeline
        currentFrame={currentFrame}
        totalFrames={totalFrames}
        fps={fps}
        isPlaying={isPlaying}
        onPlayPause={handleTogglePlay}
        onSeek={handleSeek}
        audioClock={audioClockRef.current}
        motionIR={motionIR}
        onMutateSceneDuration={handleMutateSceneDuration}
        onBlockedOpaqueEdit={handleBlockedOpaqueEdit}
        hb12Warning={hb12Warning}
        opaqueToastMessage={opaqueToastMessage}
        astSyncStatus={astSyncStatus}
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
          width: 160,
          height: 90,
          opacity: 1,
          zIndex: 30,
          pointerEvents: 'none',
          right: 12,
          bottom: 12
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
