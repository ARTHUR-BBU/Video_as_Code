import React, { useRef, useEffect, useState, useCallback, useMemo } from 'react';

export interface VectorAnimHandle {
  seek: (timeSec: number) => void;
  pause: () => void;
  time: () => number;
  duration: () => number;
}

export interface VectorHostProps {
  /** Current timeline frame driven by App.tsx / WebAudioMasterClock. */
  currentFrame: number;
  /** Timeline frames per second (default: 60). */
  fps?: number;
  /** Total timeline duration in frames (default: 900). */
  totalFrames?: number;
  /** Whether continuous playback is active. */
  isPlaying?: boolean;
  /** Optional external HTML composition URL; when omitted, uses built-in deterministic SVG srcDoc. */
  src?: string;
  /** Optional custom srcDoc HTML string overriding the default embedded vector scene. */
  srcDoc?: string;
  /** Optional title for the iframe accessibility attribute. */
  title?: string;
  /** Optional callback when iframe reports ready. */
  onReady?: () => void;
  /** Optional callback when a frame seek is committed. */
  onSeekCommit?: (payload: { frame: number; timeSec: number; latencyMs: number }) => void;
  /** Optional extra CSS class on the outer container. */
  className?: string;
}

interface VectorIframeWindow extends Window {
  anim?: VectorAnimHandle;
}

/**
 * Generates a self-contained, offline-safe, deterministic 1920x1080 SVG/GSAP-compatible
 * vector composition exposing `window.anim.seek(t)` for WBS-1.4 frame-exact scrubbing.
 */
function buildDefaultVectorSrcDoc(fps: number, totalFrames: number): string {
  const durationSec = +(totalFrames / fps).toFixed(6);
  return `<!DOCTYPE html>
<html lang="en" data-current-frame="0" data-seek-time-s="0.0000">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>VAC VectorHost SVG/GSAP Stage</title>
  <style>
    * { box-sizing: border-box; margin: 0; padding: 0; }
    html, body {
      width: 100%;
      height: 100%;
      overflow: hidden;
      background: #080a10;
      font-family: ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace;
    }
    svg#stage {
      width: 100%;
      height: 100%;
      display: block;
    }
  </style>
</head>
<body>
  <svg id="stage" viewBox="0 0 1920 1080" preserveAspectRatio="xMidYMid meet" xmlns="http://www.w3.org/2000/svg">
    <defs>
      <radialGradient id="bgGlow" cx="50%" cy="50%" r="65%">
        <stop offset="0%" stop-color="#14213d" />
        <stop offset="55%" stop-color="#0b1020" />
        <stop offset="100%" stop-color="#06070c" />
      </radialGradient>
      <linearGradient id="accentGrad" x1="0%" y1="0%" x2="100%" y2="100%">
        <stop offset="0%" stop-color="#38bdf8" />
        <stop offset="50%" stop-color="#818cf8" />
        <stop offset="100%" stop-color="#f472b6" />
      </linearGradient>
    </defs>

    <rect width="1920" height="1080" fill="url(#bgGlow)" />

    <!-- Subtle Swiss Bento Grid -->
    <g id="bento-grid" stroke="#1e293b" stroke-width="1" opacity="0.55">
      <line x1="240" y1="0" x2="240" y2="1080" />
      <line x1="640" y1="0" x2="640" y2="1080" />
      <line x1="960" y1="0" x2="960" y2="1080" />
      <line x1="1280" y1="0" x2="1280" y2="1080" />
      <line x1="1680" y1="0" x2="1680" y2="1080" />
      <line x1="0" y1="270" x2="1920" y2="270" />
      <line x1="0" y1="540" x2="1920" y2="540" />
      <line x1="0" y1="810" x2="1920" y2="810" />
    </g>

    <!-- Orbital Vector Mechanism -->
    <g id="orbit-group" transform="translate(960, 540)">
      <circle r="310" fill="none" stroke="#1e293b" stroke-width="2" stroke-dasharray="10 10" />
      <circle id="progress-ring" r="260" fill="none" stroke="url(#accentGrad)" stroke-width="10"
              stroke-linecap="round" stroke-dasharray="1633.628" stroke-dashoffset="1633.628"
              transform="rotate(-90)" />
      <g id="rotor">
        <polygon points="0,-165 143,82 -143,82" fill="none" stroke="#38bdf8" stroke-width="4" opacity="0.9" />
        <circle cx="0" cy="-165" r="14" fill="#38bdf8" />
        <circle cx="143" cy="82" r="10" fill="#818cf8" />
        <circle cx="-143" cy="82" r="10" fill="#f472b6" />
      </g>
      <circle id="core-pulse" r="46" fill="url(#accentGrad)" opacity="0.88" />
    </g>

    <!-- Kinetic Vector Title & Living Telemetry -->
    <g id="title-group" transform="translate(140, 140)">
      <rect x="0" y="0" width="380" height="44" rx="22" fill="#0f172a" stroke="#38bdf8" stroke-width="1.5" />
      <text x="26" y="28" fill="#38bdf8" font-size="18" font-weight="700" letter-spacing="3">MOTION2CODE · SVG/GSAP</text>
      <text id="headline" x="0" y="128" fill="#f8fafc" font-size="64" font-weight="800">Deterministic Vector Stage</text>
      <text id="subline" x="0" y="176" fill="#94a3b8" font-size="24">window.anim.seek(t) · Zero-Drift Frame Lock</text>
    </g>

    <!-- Bottom Progress Bar & Frame Readout -->
    <g transform="translate(140, 940)">
      <rect x="0" y="0" width="1640" height="12" rx="6" fill="#1e293b" />
      <rect id="bar-fill" x="0" y="0" width="0" height="12" rx="6" fill="url(#accentGrad)" />
      <text id="hud-time" x="0" y="48" fill="#cbd5e1" font-size="22">t = 0.0000s | frame = 0 / ${totalFrames}</text>
    </g>
  </svg>

  <script>
    (function () {
      const FPS = ${fps};
      const TOTAL_FRAMES = ${totalFrames};
      const DURATION_S = ${durationSec};
      const CIRCUMFERENCE = 2 * Math.PI * 260;

      const rotor = document.getElementById('rotor');
      const progressRing = document.getElementById('progress-ring');
      const corePulse = document.getElementById('core-pulse');
      const titleGroup = document.getElementById('title-group');
      const barFill = document.getElementById('bar-fill');
      const hudTime = document.getElementById('hud-time');

      let currentTimeS = 0;

      function easeOutCubic(u) {
        const clamped = Math.max(0, Math.min(1, u));
        return 1 - Math.pow(1 - clamped, 3);
      }

      function renderAtTime(t) {
        const clampedT = Number.isFinite(t) ? Math.max(0, Math.min(DURATION_S, t)) : 0;
        currentTimeS = clampedT;
        const progress = DURATION_S > 0 ? clampedT / DURATION_S : 0;
        const frame = Math.round(clampedT * FPS);

        // Deterministic continuous motion (HB18-compliant living micro-motion at every frame)
        const angleDeg = clampedT * 72; // 1 full turn every 5 seconds
        const pulseScale = 1 + 0.14 * Math.sin(clampedT * Math.PI * 2);
        const titleEase = easeOutCubic(Math.min(1, clampedT / 0.8));
        const titleY = 140 + (1 - titleEase) * 28 + Math.sin(clampedT * 1.4) * 2.5;

        if (rotor) {
          rotor.setAttribute('transform', 'rotate(' + angleDeg.toFixed(3) + ')');
        }
        if (progressRing) {
          progressRing.setAttribute('stroke-dashoffset', (CIRCUMFERENCE * (1 - progress)).toFixed(3));
        }
        if (corePulse) {
          corePulse.setAttribute('transform', 'scale(' + pulseScale.toFixed(4) + ')');
        }
        if (titleGroup) {
          titleGroup.setAttribute('transform', 'translate(140, ' + titleY.toFixed(3) + ')');
          titleGroup.setAttribute('opacity', (0.35 + 0.65 * titleEase).toFixed(4));
        }
        if (barFill) {
          barFill.setAttribute('width', (1640 * progress).toFixed(2));
        }
        if (hudTime) {
          hudTime.textContent =
            't = ' + clampedT.toFixed(4) + 's | frame = ' + frame + ' / ' + TOTAL_FRAMES;
        }

        document.documentElement.setAttribute('data-current-frame', String(frame));
        document.documentElement.setAttribute('data-seek-time-s', clampedT.toFixed(4));
      }

      window.anim = {
        seek: function (t) {
          renderAtTime(Number(t));
        },
        pause: function () {
          // Always paused and externally driven by VAC Master Clock
        },
        time: function () {
          return currentTimeS;
        },
        duration: function () {
          return DURATION_S;
        }
      };

      window.addEventListener('message', function (ev) {
        if (!ev.data || ev.data.type !== 'VAC_VECTOR_SEEK') return;
        const t0 = performance.now();
        const t = typeof ev.data.time === 'number'
          ? ev.data.time
          : (Number(ev.data.frame) || 0) / (Number(ev.data.fps) || FPS);
        window.anim.seek(t);
        const latencyMs = performance.now() - t0;
        if (window.parent && window.parent !== window) {
          window.parent.postMessage(
            {
              type: 'VAC_VECTOR_SEEK_ACK',
              frame: Math.round(t * FPS),
              time: t,
              latencyMs
            },
            '*'
          );
        }
      });

      renderAtTime(0);
      if (window.parent && window.parent !== window) {
        window.parent.postMessage({ type: 'VAC_VECTOR_READY', durationSec: DURATION_S, fps: FPS }, '*');
      }
    })();
  </script>
</body>
</html>`;
}

/**
 * Deterministic iframe-based SVG/GSAP Vector Stage Host (WBS-1.4).
 * Drives `iframe.contentWindow.anim.seek(currentFrame / fps)` synchronously with zero drift.
 */
export const VectorHost: React.FC<VectorHostProps> = ({
  currentFrame,
  fps = 60,
  totalFrames = 900,
  isPlaying = false,
  src,
  srcDoc,
  title = 'VAC VectorHost SVG/GSAP Stage',
  onReady,
  onSeekCommit,
  className = ''
}) => {
  const iframeRef = useRef<HTMLIFrameElement | null>(null);
  const [iframeLoaded, setIframeLoaded] = useState(false);
  const [seekLatencyMs, setSeekLatencyMs] = useState<number>(0);
  const [committedFrame, setCommittedFrame] = useState<number>(currentFrame);

  const safeFps = Number.isFinite(fps) && fps > 0 ? fps : 60;
  const seekTimeS = currentFrame / safeFps;
  const seekTimeFormatted = seekTimeS.toFixed(4);

  const resolvedSrcDoc = useMemo(() => {
    if (src) return undefined;
    return srcDoc ?? buildDefaultVectorSrcDoc(safeFps, totalFrames);
  }, [src, srcDoc, safeFps, totalFrames]);

  const performSyncSeek = useCallback(
    (frame: number) => {
      const t = frame / safeFps;
      const iframe = iframeRef.current;
      if (!iframe) return;

      const t0 = performance.now();
      let invokedDirect = false;

      try {
        const win = iframe.contentWindow as VectorIframeWindow | null;
        if (win && win.anim && typeof win.anim.seek === 'function') {
          win.anim.seek(t);
          invokedDirect = true;
        }
      } catch {
        // Cross-origin iframe: fall back to postMessage below
      }

      if (invokedDirect) {
        const latencyMs = +(performance.now() - t0).toFixed(2);
        setSeekLatencyMs(latencyMs);
        setCommittedFrame(frame);
        onSeekCommit?.({ frame, timeSec: t, latencyMs });
      } else if (iframe.contentWindow) {
        iframe.contentWindow.postMessage(
          {
            type: 'VAC_VECTOR_SEEK',
            frame,
            time: t,
            fps: safeFps
          },
          '*'
        );
      }
    },
    [safeFps, onSeekCommit]
  );

  // Synchronously drive window.anim.seek(currentFrame / fps) whenever frame or load state changes
  useEffect(() => {
    if (!iframeLoaded) return;
    performSyncSeek(currentFrame);
  }, [currentFrame, iframeLoaded, performSyncSeek]);

  // Listen for cross-origin ACK & ready handshake messages
  useEffect(() => {
    const handleMessage = (e: MessageEvent) => {
      if (!e.data || typeof e.data !== 'object') return;
      if (e.data.type === 'VAC_VECTOR_READY') {
        setIframeLoaded(true);
        (window as unknown as Record<string, unknown>).__VAC_VECTOR_READY__ = true;
        onReady?.();
      } else if (e.data.type === 'VAC_VECTOR_SEEK_ACK') {
        const ackFrame = Number(e.data.frame);
        const latencyMs = typeof e.data.latencyMs === 'number' ? +e.data.latencyMs.toFixed(2) : 0;
        setCommittedFrame(ackFrame);
        setSeekLatencyMs(latencyMs);
        onSeekCommit?.({ frame: ackFrame, timeSec: ackFrame / safeFps, latencyMs });
      }
    };
    window.addEventListener('message', handleMessage);
    return () => window.removeEventListener('message', handleMessage);
  }, [onReady, onSeekCommit, safeFps]);

  // Expose imperative seek hook for master clock / CDP automation
  useEffect(() => {
    const w = window as unknown as Record<string, unknown>;
    w.__VAC_VECTOR_SEEK_DIRECT__ = (frame: number) => {
      performSyncSeek(frame);
    };
    return () => {
      delete w.__VAC_VECTOR_SEEK_DIRECT__;
      delete w.__VAC_VECTOR_READY__;
    };
  }, [performSyncSeek]);

  const handleIframeLoad = useCallback(() => {
    setIframeLoaded(true);
    (window as unknown as Record<string, unknown>).__VAC_VECTOR_READY__ = true;
    performSyncSeek(currentFrame);
    onReady?.();
  }, [currentFrame, performSyncSeek, onReady]);

  return (
    <div
      data-testid="vector-host-stage"
      data-current-frame={String(currentFrame)}
      data-seek-time-s={seekTimeFormatted}
      data-playing={String(isPlaying)}
      className={`relative w-full h-full flex items-center justify-center bg-[#06070c] overflow-hidden select-none ${className}`}
    >
      <iframe
        ref={iframeRef}
        data-testid="vector-host-iframe"
        data-current-frame={String(currentFrame)}
        data-seek-time-s={seekTimeFormatted}
        title={title}
        src={src}
        srcDoc={resolvedSrcDoc}
        sandbox="allow-scripts allow-same-origin"
        onLoad={handleIframeLoad}
        className="w-full h-full border-0 pointer-events-auto"
        style={{
          width: '100%',
          height: '100%',
          maxWidth: '1920px',
          maxHeight: '1080px',
          aspectRatio: '16/9'
        }}
      />

      {/* VectorHost Telemetry Pill */}
      <div className="absolute top-3 left-3 bg-[#12141a]/95 border border-[#232733] px-2.5 py-1 rounded text-[11px] font-mono flex items-center space-x-2 text-slate-300 pointer-events-none z-10">
        <span className={`w-2 h-2 rounded-full ${iframeLoaded ? 'bg-sky-400' : 'bg-amber-400 animate-pulse'}`} />
        <span className="text-white font-semibold">VectorHost (SVG/GSAP):</span>
        <span className="text-sky-400">f{committedFrame}</span>
        <span className="text-slate-500">|</span>
        <span className="text-indigo-300">t={seekTimeFormatted}s</span>
        <span className="text-slate-500">|</span>
        <span>
          Seek: <strong className="text-emerald-400">{seekLatencyMs}ms</strong>
        </span>
      </div>
    </div>
  );
};
