/**
 * Video-as-Code Studio - Per-Engine Canonical MotionIR Datasets (M5.1 UAT)
 *
 * Supplies authentic, engine-specific 5-track MotionIR timelines so switching
 * Remotion / HyperFrames / Vector(SVG) synchronizes:
 *  (a) 5-Track RigidTimeline (Scenes, Fragments, Earshot Cues, Telemetry)
 *  (b) Left Explorer Scenes Tree
 *  (c) Right Code Sync & Inspector Tabs
 *
 * Remotion defaults to the untouched canonical BRONZE_HERITAGE_MOTION_IR (900f @ 60fps).
 */

import { BRONZE_HERITAGE_MOTION_IR, type MotionIR } from '../models/motion_ir';
import type { RigidTimelineMotionIR } from '../components/timeline/RigidTimeline';

export type VacEngineId = 'remotion' | 'hyperframes' | 'motion2code';

/**
 * HyperFrames GSAP/HTML Timeline (12s @ 60fps = 720f)
 * 4 clips with data-start / data-duration HTML segments, GSAP transitions,
 * Earshot cues, and 1 OPAQUE_USER_CODE imperative GSAP shader clip.
 */
export const HYPERFRAMES_MOTION_IR: MotionIR = {
  version: '2.1.1',
  meta: {
    projectId: 'hyperframes-gsap-launch',
    compositionName: 'HyperFramesLaunchFilm',
    fps: 60,
    bpm: 120,
    totalDurationFrames: 720,
    totalDurationSeconds: 12.0
  },
  designTokens: {
    groundColor: '#0A0D14',
    accentColor: '#0A84FF',
    fontDisplay: 'SF Pro Display, Inter, sans-serif',
    fontMono: 'JetBrains Mono, SF Mono, monospace'
  },
  tracks: {
    scenes: [
      {
        id: 'hf-clip-01',
        name: 'Clip 01: data-start="0s" Hero Kinetic Reveal',
        sourceFile: 'compositions/hyperframes/index.html#clip-hero',
        startFrame: 0,
        durationFrames: 180,
        transitionIn: { type: 'waterfall', durationFrames: 18 },
        ownership: 'MANAGED_DECLARATIVE'
      },
      {
        id: 'hf-clip-02',
        name: 'Clip 02: data-start="3s" GSAP Bento Cascade',
        sourceFile: 'compositions/hyperframes/clips/bento_cascade.html',
        startFrame: 180,
        durationFrames: 180,
        transitionIn: { type: 'zoom_through', durationFrames: 24 },
        ownership: 'MANAGED_DECLARATIVE'
      },
      {
        id: 'hf-clip-03',
        name: 'Clip 03: data-start="6s" Custom GSAP Shader Bridge',
        sourceFile: 'compositions/hyperframes/clips/shader_bridge.js',
        startFrame: 360,
        durationFrames: 180,
        transitionIn: { type: 'rack_focus', durationFrames: 20 },
        ownership: 'OPAQUE_USER_CODE'
      },
      {
        id: 'hf-clip-04',
        name: 'Clip 04: data-start="9s" Lockup & CTA Outro',
        sourceFile: 'compositions/hyperframes/clips/cta_outro.html',
        startFrame: 540,
        durationFrames: 180,
        transitionIn: { type: 'waterfall', durationFrames: 16 },
        ownership: 'MANAGED_DECLARATIVE'
      }
    ],
    fragments: [
      { id: 'hf-frag-1', text: 'HTML is the canvas.', sceneId: 'hf-clip-01', startFrame: 18, holdFrames: 72, wordCount: 4 },
      { id: 'hf-frag-2', text: 'Paused single timeline.', sceneId: 'hf-clip-01', startFrame: 105, holdFrames: 60, wordCount: 3 },
      { id: 'hf-frag-3', text: 'Zero frame drift.', sceneId: 'hf-clip-02', startFrame: 210, holdFrames: 85, wordCount: 3 },
      { id: 'hf-frag-4', text: 'Deterministic GSAP seek.', sceneId: 'hf-clip-03', startFrame: 390, holdFrames: 90, wordCount: 3 },
      { id: 'hf-frag-5', text: 'Ship 60fps everywhere.', sceneId: 'hf-clip-04', startFrame: 575, holdFrames: 115, wordCount: 3 }
    ],
    audioCues: [
      { id: 'hf-cue-1', soundId: 'earshot_glass_tap_clean', triggerFrame: 18, offsetMs: -30, bedDb: -9.0 },
      { id: 'hf-cue-2', soundId: 'earshot_whoosh_zoom_cut', triggerFrame: 180, offsetMs: -33, bedDb: -10.5 },
      { id: 'hf-cue-3', soundId: 'earshot_sub_pulse_synth', triggerFrame: 360, offsetMs: -25, bedDb: -12.0 },
      { id: 'hf-cue-4', soundId: 'earshot_resolve_chime_hi', triggerFrame: 540, offsetMs: -40, bedDb: -8.5 }
    ],
    telemetry: [
      { frame: 0, instantFps: 60.0, deltaMs: 16.64, isDrop: false, audioDriftMs: 0.09, astSyncStatus: 'CLEAN' },
      { frame: 180, instantFps: 60.0, deltaMs: 16.61, isDrop: false, audioDriftMs: 0.14, astSyncStatus: 'CLEAN' },
      { frame: 360, instantFps: 60.0, deltaMs: 16.66, isDrop: false, audioDriftMs: 0.16, astSyncStatus: 'LOCKED' },
      { frame: 540, instantFps: 60.0, deltaMs: 16.62, isDrop: false, audioDriftMs: 0.11, astSyncStatus: 'CLEAN' }
    ]
  }
};

/**
 * Vector / SVG (motion2code) Timeline (9s @ 60fps = 540f)
 * 3 inline SVG path/morph scenes driven deterministically by window.anim.seek(t).
 */
export const MOTION2CODE_MOTION_IR: MotionIR = {
  version: '2.1.1',
  meta: {
    projectId: 'vector-svg-seek-loop',
    compositionName: 'VectorSvgAnimSeek',
    fps: 60,
    bpm: 120,
    totalDurationFrames: 540,
    totalDurationSeconds: 9.0
  },
  designTokens: {
    groundColor: '#090B10',
    accentColor: '#30D158',
    fontDisplay: 'Space Grotesk, SF Pro Display, sans-serif',
    fontMono: 'JetBrains Mono, SF Mono, monospace'
  },
  tracks: {
    scenes: [
      {
        id: 'svg-scene-01',
        name: 'SVG 01: Bezier Stroke Draw (anim.seek)',
        sourceFile: 'compositions/vector_svg/stroke_draw.svg',
        startFrame: 0,
        durationFrames: 180,
        transitionIn: { type: 'waterfall', durationFrames: 15 },
        ownership: 'MANAGED_DECLARATIVE'
      },
      {
        id: 'svg-scene-02',
        name: 'SVG 02: Path Morph & Vector Grid',
        sourceFile: 'compositions/vector_svg/path_morph.svg',
        startFrame: 180,
        durationFrames: 180,
        transitionIn: { type: 'rack_focus', durationFrames: 20 },
        ownership: 'MANAGED_DECLARATIVE'
      },
      {
        id: 'svg-scene-03',
        name: 'SVG 03: Seamless Loop Seal & Lockup',
        sourceFile: 'compositions/vector_svg/loop_lockup.svg',
        startFrame: 360,
        durationFrames: 180,
        transitionIn: { type: 'zoom_through', durationFrames: 18 },
        ownership: 'MANAGED_DECLARATIVE'
      }
    ],
    fragments: [
      { id: 'svg-frag-1', text: 'stroke-dashoffset: 0', sceneId: 'svg-scene-01', startFrame: 20, holdFrames: 75, wordCount: 2 },
      { id: 'svg-frag-2', text: 'MorphSVG bezier curve.', sceneId: 'svg-scene-02', startFrame: 205, holdFrames: 90, wordCount: 3 },
      { id: 'svg-frag-3', text: 'window.anim.seek(t)', sceneId: 'svg-scene-03', startFrame: 390, holdFrames: 110, wordCount: 1 }
    ],
    audioCues: [
      { id: 'svg-cue-1', soundId: 'earshot_vector_pen_click', triggerFrame: 20, offsetMs: -20, bedDb: -10.0 },
      { id: 'svg-cue-2', soundId: 'earshot_morph_sweep_soft', triggerFrame: 180, offsetMs: -33, bedDb: -9.5 },
      { id: 'svg-cue-3', soundId: 'earshot_loop_snap_chime', triggerFrame: 360, offsetMs: -28, bedDb: -11.0 }
    ],
    telemetry: [
      { frame: 0, instantFps: 60.0, deltaMs: 16.58, isDrop: false, audioDriftMs: 0.08, astSyncStatus: 'CLEAN' },
      { frame: 180, instantFps: 60.0, deltaMs: 16.60, isDrop: false, audioDriftMs: 0.11, astSyncStatus: 'CLEAN' },
      { frame: 360, instantFps: 60.0, deltaMs: 16.59, isDrop: false, audioDriftMs: 0.10, astSyncStatus: 'CLEAN' }
    ]
  }
};

export function createInitialEngineMotionIRMap(): Record<VacEngineId, RigidTimelineMotionIR> {
  return {
    remotion: BRONZE_HERITAGE_MOTION_IR,
    hyperframes: HYPERFRAMES_MOTION_IR,
    motion2code: MOTION2CODE_MOTION_IR
  };
}
