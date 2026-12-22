import React from 'react';
import { AbsoluteFill, Sequence, interpolate, useCurrentFrame } from 'remotion';

/**
 * Computes a dynamic frame count at runtime.
 * Sequences bound to this expression are classified as OPAQUE_USER_CODE
 * so GUI duration mutations cannot silently overwrite procedural logic.
 */
function computeDynamicFrames(): number {
  const baseBeatFrames = 60;
  const gridCycles = 3;
  return baseBeatFrames * gridCycles;
}

export const BronzeHeritageVideo: React.FC = () => {
  const frame = useCurrentFrame();
  const titleOpacity = interpolate(frame, [0, 24], [0, 1], {
    extrapolateRight: 'clamp',
  });

  return (
    <AbsoluteFill
      style={{
        backgroundColor: '#07080a',
        color: '#f5efe6',
        fontFamily: 'Playfair Display, Songti SC, serif',
      }}
    >
      {/* @vac:managed */}
      <Sequence name="Act1_HeroTitle" from={0} durationInFrames={270}>
        <AbsoluteFill
          style={{
            justifyContent: 'center',
            alignItems: 'center',
            opacity: titleOpacity,
          }}
        >
          <h1 style={{ fontSize: 84, letterSpacing: 6, color: '#d4af37' }}>
            鸿蒙未判 · 以铜铸礼
          </h1>
        </AbsoluteFill>
      </Sequence>

      {/* @vac:managed */}
      <Sequence name="Act2_Inscription" from={270} durationInFrames={360}>
        <AbsoluteFill
          style={{
            justifyContent: 'center',
            alignItems: 'center',
          }}
        >
          <p style={{ fontSize: 48, letterSpacing: 4, color: '#e6d8b5' }}>
            吉金铭文 · 天地神序
          </p>
        </AbsoluteFill>
      </Sequence>

      {/* @vac:managed */}
      <Sequence name="Act3_Climax" from={630} durationInFrames={270}>
        <AbsoluteFill
          style={{
            justifyContent: 'center',
            alignItems: 'center',
          }}
        >
          <h2 style={{ fontSize: 72, letterSpacing: 8, color: '#d4af37' }}>
            国之重器 · 鼎立千秋
          </h2>
        </AbsoluteFill>
      </Sequence>

      {/* Opaque procedural scene: intentionally dynamic expression */}
      <Sequence name="Act4_DynamicGrid" from={900} durationInFrames={computeDynamicFrames()}>
        <AbsoluteFill
          style={{
            justifyContent: 'center',
            alignItems: 'center',
          }}
        >
          <span style={{ fontSize: 32, fontFamily: 'JetBrains Mono, monospace', color: '#9ca3af' }}>
            PROCEDURAL_BENTO_GRID
          </span>
        </AbsoluteFill>
      </Sequence>
    </AbsoluteFill>
  );
};

export default BronzeHeritageVideo;
