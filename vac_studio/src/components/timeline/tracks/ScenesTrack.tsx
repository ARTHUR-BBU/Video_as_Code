/**
 * Video-as-Code Studio - Track 2: Scenes & Cuts Track (镜头分镜轨)
 * Standard: ISO/IEC/IEEE 29148:2018 | PRD v2.1.2 §3.2 Module 2 & §3.4
 *
 * 绑定底层数据: MotionIR.tracks.scenes[]
 * 功能规范:
 * 1. 结构化呈现 Act 1 / Act 2 / Act 3 分镜色块；
 * 2. 标注转场类型 (waterfall, rack_focus, zoom_through) 与持续帧数；
 * 3. 标注代码托管权状态 (MANAGED_DECLARATIVE vs OPAQUE_USER_CODE)；
 * 4. 标识源码映射路径 (如 src/compositions/bronze_heritage/acts/Act1.tsx)；
 * 5. 支持 MDZ 场景右边缘拖拽调长，并在 OPAQUE_USER_CODE 动态表达式场景拦截写回。
 */

import React, { useRef, useState, useEffect, useCallback } from 'react';
import { SceneTrackItem } from '../../../models/motion_ir';

export interface SceneTrackDisplayItem extends SceneTrackItem {
  /** Explicitly controls whether GUI duration resize is permitted (false => opaque lock). */
  durationEditable?: boolean;
  /** Server AST parser alias for read-only / locked dynamic scene. */
  isReadOnly?: boolean;
  /** Human/machine reason why duration is locked as OPAQUE_USER_CODE. */
  opaqueReason?: string;
  /** Server AST parser alias for opaque lock reason. */
  lockReason?: string;
}

export interface ScenesTrackProps {
  scenes: SceneTrackDisplayItem[];
  totalFrames: number;
  zoom?: number;
  selectedSceneId?: string | null;
  onSelectScene?: (sceneId: string) => void;
  onMutateSceneDuration?: (sceneId: string, newDurationFrames: number) => void;
  onBlockedOpaqueEdit?: (sceneId: string, reason: string) => void;
  hideInlineLabel?: boolean;
}

interface ActiveDragState {
  sceneId: string;
  startX: number;
  initialDuration: number;
  trackWidth: number;
  previewDuration: number;
}

const MIN_SCENE_DURATION_FRAMES = 15;

function isSceneOpaque(scene: SceneTrackDisplayItem): boolean {
  return (
    scene.durationEditable === false ||
    Boolean(scene.opaqueReason) ||
    scene.isReadOnly === true ||
    scene.ownership === 'OPAQUE_USER_CODE'
  );
}

function resolveOpaqueReason(scene: SceneTrackDisplayItem): string {
  return (
    scene.opaqueReason ||
    scene.lockReason ||
    'OPAQUE_USER_CODE: Dynamic expression controls durationInFrames'
  );
}

export const ScenesTrack: React.FC<ScenesTrackProps> = React.memo(({
  scenes,
  totalFrames = 900,
  zoom: _zoom,
  selectedSceneId,
  onSelectScene,
  onMutateSceneDuration,
  onBlockedOpaqueEdit,
  hideInlineLabel = false
}) => {
  const laneRef = useRef<HTMLDivElement>(null);
  const activeDragRef = useRef<ActiveDragState | null>(null);
  const [dragPreview, setDragPreview] = useState<{ sceneId: string; durationFrames: number } | null>(null);

  const computeNextDuration = useCallback(
    (clientX: number, drag: ActiveDragState): number => {
      const safeWidth = Math.max(1, drag.trackWidth);
      const deltaPx = clientX - drag.startX;
      const deltaFrames = Math.round((deltaPx / safeWidth) * totalFrames);
      return Math.max(MIN_SCENE_DURATION_FRAMES, drag.initialDuration + deltaFrames);
    },
    [totalFrames]
  );

  useEffect(() => {
    const handlePointerMove = (e: PointerEvent) => {
      const drag = activeDragRef.current;
      if (!drag) return;
      const nextDuration = computeNextDuration(e.clientX, drag);
      drag.previewDuration = nextDuration;
      setDragPreview({ sceneId: drag.sceneId, durationFrames: nextDuration });
    };

    const handlePointerUp = (e: PointerEvent) => {
      const drag = activeDragRef.current;
      if (!drag) return;
      const finalDuration = computeNextDuration(e.clientX, drag);
      activeDragRef.current = null;
      setDragPreview(null);

      if (finalDuration !== drag.initialDuration) {
        onMutateSceneDuration?.(drag.sceneId, finalDuration);
      }
    };

    window.addEventListener('pointermove', handlePointerMove);
    window.addEventListener('pointerup', handlePointerUp);
    window.addEventListener('pointercancel', handlePointerUp);
    return () => {
      window.removeEventListener('pointermove', handlePointerMove);
      window.removeEventListener('pointerup', handlePointerUp);
      window.removeEventListener('pointercancel', handlePointerUp);
    };
  }, [computeNextDuration, onMutateSceneDuration]);

  const handleResizePointerDown = useCallback(
    (e: React.PointerEvent<HTMLDivElement>, scene: SceneTrackDisplayItem, opaque: boolean) => {
      e.stopPropagation();
      e.preventDefault();

      if (opaque) {
        onBlockedOpaqueEdit?.(scene.id, resolveOpaqueReason(scene));
        return;
      }

      const trackWidth = laneRef.current?.getBoundingClientRect().width ?? 1000;
      const initialDuration = Math.max(MIN_SCENE_DURATION_FRAMES, scene.durationFrames);
      activeDragRef.current = {
        sceneId: scene.id,
        startX: e.clientX,
        initialDuration,
        trackWidth,
        previewDuration: initialDuration
      };
      setDragPreview({ sceneId: scene.id, durationFrames: initialDuration });
    },
    [onBlockedOpaqueEdit]
  );

  const safeTotalFrames = Math.max(1, totalFrames);

  return (
    <div
      data-testid="vac-scenes-track"
      className="relative h-9 bg-[#0b0c10] border-b border-[#232733] select-none overflow-hidden flex items-center px-1 font-mono text-[10px]"
    >
      {/* Track Label */}
      {!hideInlineLabel && (
        <div className="absolute left-1 top-1 z-10 px-1 py-0.5 rounded bg-[#181a24] text-[#8e98ac] text-[8px] font-bold tracking-wider uppercase border border-[#272d3f] pointer-events-none">
          Track 2: Scenes
        </div>
      )}

      {/* Render Scenes */}
      <div ref={laneRef} className={`w-full h-7 relative ${hideInlineLabel ? '' : 'mt-1'}`}>
        {scenes.map((scene, idx) => {
          const opaque = isSceneOpaque(scene);
          const opaqueReason = opaque ? resolveOpaqueReason(scene) : undefined;
          const isDraggingThis = dragPreview?.sceneId === scene.id;
          const rawDuration = isDraggingThis ? dragPreview.durationFrames : scene.durationFrames;
          const visualDuration =
            rawDuration > 0
              ? rawDuration
              : Math.max(60, Math.round(safeTotalFrames / Math.max(1, scenes.length)));

          const leftPercent = (scene.startFrame / safeTotalFrames) * 100;
          const widthPercent = Math.min(100 - leftPercent, (visualDuration / safeTotalFrames) * 100);
          const isSelected = selectedSceneId === scene.id;

          // Color palette per act (amber lock styling for opaque scenes)
          const actThemes = [
            'from-amber-950/60 to-amber-900/30 border-amber-600/50 text-amber-200',
            'from-emerald-950/60 to-emerald-900/30 border-emerald-600/50 text-emerald-200',
            'from-blue-950/60 to-blue-900/30 border-blue-600/50 text-blue-200'
          ];
          const theme = opaque
            ? 'from-amber-950/80 to-rose-950/50 border-amber-500/70 text-amber-100'
            : actThemes[idx % actThemes.length];

          return (
            <div
              key={scene.id}
              data-testid={`scene-block-${scene.id}`}
              data-scene-id={scene.id}
              data-opaque={opaque ? 'true' : 'false'}
              onClick={() => onSelectScene?.(scene.id)}
              className={`absolute top-0 bottom-0 rounded-sm border pl-2 pr-3 py-0.5 bg-gradient-to-r flex items-center justify-between cursor-pointer transition-colors ${theme} ${
                isSelected || isDraggingThis ? 'ring-2 ring-white/60 brightness-125' : 'hover:brightness-110'
              }`}
              style={{
                left: `${leftPercent}%`,
                width: `${widthPercent}%`
              }}
              title={
                opaque
                  ? `${scene.name} | 🔒 OPAQUE_USER_CODE (${opaqueReason}) | Source: ${scene.sourceFile}`
                  : `${scene.name} (${rawDuration}f) | Source: ${scene.sourceFile}`
              }
            >
              <div className="flex items-center space-x-1.5 min-w-0 truncate">
                <span className="font-bold text-[9px] text-white truncate">
                  {scene.name}
                </span>
                <span className="text-[8px] text-slate-300 shrink-0">
                  {rawDuration > 0 ? `[${rawDuration}f]` : '[dynamic]'}
                </span>
                {opaque && (
                  <span
                    data-testid={`scene-opaque-badge-${scene.id}`}
                    data-opaque="true"
                    className="inline-flex items-center px-1 py-0.2 rounded bg-amber-950/90 border border-amber-500/80 text-amber-200 text-[8px] font-bold tracking-tight shrink-0"
                    title={opaqueReason}
                  >
                    🔒 OPAQUE_USER_CODE
                  </span>
                )}
              </div>

              {/* Transition Badge */}
              {scene.transitionIn && !opaque && (
                <div className="hidden sm:flex items-center space-x-1 px-1 py-0.2 rounded bg-black/40 border border-white/10 text-[8px] text-cyan-300 shrink-0">
                  <span>⇄ {scene.transitionIn.type}</span>
                  <span className="text-slate-400 font-mono">
                    ({scene.transitionIn.durationFrames}f)
                  </span>
                </div>
              )}

              {/* Interactive Right-Edge Drag-Resize Handle (z-40 sits above PlayheadCanvas z-30) */}
              <div
                data-testid={`scene-resize-handle-${scene.id}`}
                data-opaque={opaque ? 'true' : 'false'}
                role="slider"
                aria-label={`Resize duration for ${scene.name}`}
                aria-valuenow={rawDuration > 0 ? rawDuration : undefined}
                aria-disabled={opaque}
                onPointerDown={(e) => handleResizePointerDown(e, scene, opaque)}
                onClick={(e) => e.stopPropagation()}
                className={`absolute top-0 bottom-0 right-0 w-2.5 z-40 flex items-center justify-center group pointer-events-auto ${
                  opaque
                    ? 'cursor-not-allowed bg-amber-500/25 hover:bg-amber-500/45'
                    : isDraggingThis
                    ? 'cursor-ew-resize bg-cyan-400/50'
                    : 'cursor-ew-resize hover:bg-white/25'
                }`}
                title={
                  opaque
                    ? `Locked: ${opaqueReason}`
                    : `Drag to resize ${scene.name} duration (${rawDuration}f)`
                }
              >
                <span
                  className={`w-0.5 h-3.5 rounded-full transition-colors ${
                    opaque
                      ? 'bg-amber-300/90'
                      : isDraggingThis
                      ? 'bg-cyan-200'
                      : 'bg-white/40 group-hover:bg-white'
                  }`}
                />
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
});
