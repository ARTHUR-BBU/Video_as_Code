import React, { useEffect, useRef } from 'react';
import { staticFile } from 'remotion';

interface BronzeVesselHeroProps {
  scale: number;
  panX: number;
  panY: number;
  opacity?: number;
}

const TARGET_W = 480;
const TARGET_H = 360;

export const BronzeVesselHero: React.FC<BronzeVesselHeroProps> = ({
  scale,
  panX,
  panY,
  opacity = 1,
}) => {
  const canvasRef = useRef<HTMLCanvasElement>(null);

  useEffect(() => {
    const img = new Image();
    img.crossOrigin = 'anonymous';
    img.decoding = 'async';
    img.onload = () => {
      const canvas = canvasRef.current;
      if (!canvas) return;
      const ctx = canvas.getContext('2d');
      if (!ctx) return;
      ctx.clearRect(0, 0, TARGET_W, TARGET_H);
      ctx.drawImage(img, 0, 0, TARGET_W, TARGET_H);
    };
    img.src = staticFile('assets/ritual-tripod-cauldron-with-cover-ding.jpg');
  }, []);

  return (
    <div
      style={{
        position: 'absolute',
        inset: 0,
        overflow: 'hidden',
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'center',
        opacity,
        contain: 'strict',
      }}
    >
      {/* Downsampled 480x360 surface from 4000x3001 Met Museum Photograph for 60fps Software-GL & GPU lock */}
      <canvas
        ref={canvasRef}
        width={TARGET_W}
        height={TARGET_H}
        aria-label="Ritual Tripod Cauldron with Cover (Ding), 5th-4th century BCE, The Metropolitan Museum of Art"
        style={{
          width: '100%',
          height: '100%',
          objectFit: 'contain',
          transform: `translate3d(${panX}px, ${panY}px, 0) scale(${scale})`,
          transformOrigin: 'center center',
        }}
      />
    </div>
  );
};
