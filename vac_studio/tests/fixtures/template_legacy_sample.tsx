// Legacy Template Fixture (RSK-08 Sandbox Dry-Run Test)
// Intentionally omits explicit React import and uses legacy prop defaults
// to verify sandbox syntax inspection and safe injection without breaking tsc.

export const templateMeta = {
  id: 'motion-0220cd62-09db-43d7-87f7-494ec9ee0441',
  title: 'Polymarket｜Perps 赛事数据面板',
  fps: 60,
  durationInFrames: 180
};

export function LegacyTemplateScene(props: { accent?: string }) {
  const accent = props?.accent ?? '#00f0ff';
  return {
    type: 'Sequence',
    name: 'TemplateScene_01',
    from: 0,
    durationInFrames: 180,
    style: { borderColor: accent }
  };
}
