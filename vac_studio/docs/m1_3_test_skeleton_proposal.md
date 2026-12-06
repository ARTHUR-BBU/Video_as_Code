# M1.3 验收测试骨架方案 v2：零回声独立读回与真浏览器 CDP 驱动 (TC-SYNC-02 & TC-SYNC-03)

> **交付原则**：遵循「测试骨架先行、先审骨架再放行实现」与 **PR-First 远端交付铁律 (Lesson B3)**。本版依据外部审计组（GLM/Eve）《M1.3 骨架受理备忘》五项整改意见完成彻底重写，消除全部引擎自报与合成 tick，改为 **Chrome CDP 真实浏览器独立读回与真实标签页切换**；`src/sync/*` 业务引擎待外部审计组签字放行后再行实现。

---

## 一、P0 结构性缺陷全量清零（含 `server/studio_launcher.ts`）

1. **全库 16 处跨平台 ESM 入口守卫统一**：在首版修复 `vac_studio/tests/` 15 个脚本的基础上，本次同步完成最后一处 `vac_studio/server/studio_launcher.ts` 的跨平台改造：
   ```ts
   if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href)
   ```
   全仓 `vac_studio/server/*.ts` 与 `vac_studio/tests/*.ts` 旧守卫残留已归零。
2. **`ChromeCdpHarness` 真实后台节流与多标签页能力扩展**（`vac_studio/tests/chrome_cdp_harness.ts`）：
   - 保持对 M0/M1.1 旧调用方的 100% 向后兼容；
   - 新增 `{ enableBackgroundThrottling: true }` 选项：开启时移除 `--disable-background-timer-throttling`、`--disable-renderer-backgrounding` 与 `--disable-backgrounding-occluded-windows`，使 Chrome 在切后台时真实触发节流与原生 `visibilitychange`；
   - 新增 `createTab`、`activateTab`、`closeTab`（基于 CDP `Target.createTarget` / `Target.activateTarget` / `Target.closeTarget`），并支持跨平台 Chrome 路径解析。

---

## 二、M1.3 零回声测试骨架契约（PRD v2.1.2 §8.2 用例 4 & 用例 5）

### C1：`TC-SYNC-02` 逐帧擦洗与零误差时间冻结 (`vac_studio/tests/measure_scrub_diff_lock.ts`)
- **对标条款**：PRD v2.1.2 §8.2 用例 4（`REQ-CLK-03`）。
- **零回声独立读回设计**：
  1. **丢弃返回值**：测试依次驱动跳变序列 `[120, 899, 0, 450, 0, 450]`，显式丢弃 `window.__VAC_SCRUB_TO_FRAME__()` 的一切返回值，不信任任何引擎自报字段；
  2. **光学条码像素解码**：等待 2 帧 `rAF` 提交后，通过 CDP `ctx.getImageData()` 读取 `#vac-ref-diff-canvas` 右上角 16 个 `8x8` 离散像素块（`lum >= 200 -> 1`，`lum <= 55 -> 0`，MSB-first），由测试独立解码 `opticalDecodedFrame` 并独立换算 SMPTE 60fps 时间码（`00:00:07:30`）；
  3. **双流独立读回与零容差时间切片**：同步读回 `window.__VAC_GET_REMOTION_CURRENT_FRAME__()`、`window.__VAC_GET_MASTER_CLOCK_TIME_S__()` 与 `canvas.dataset.ptsMs`，严格断言 `clockDeltaMs === 0`、`audioClockDeltaMs === 0`、`ptsDeltaMs === 0`；
  4. **全帧像素 SHA-256 零残留校验**：在浏览器端对 `getImageData().data` 计算 `crypto.subtle.digest('SHA-256')`，断言 `F450` 像素指纹与 `[120, 899, 0]` 均不同，且第二次回跳 `F450`（`0 -> 450`）与第一次 `F450` 像素 SHA-256 逐字节一致。
- **骨架期诚实失败**：在 `src/sync/scrubDiffController.ts` 尚未实现前，动态导入存在性门禁即诚实退出并输出 `FAILED (SKELETON_AUDIT_MODE)`（骨架期无需启动 Chrome）。

### C2：`TC-SYNC-03` 后台标签页节流防抖与可见性恢复 (`vac_studio/tests/measure_visibility_throttle.ts`)
- **对标条款**：PRD v2.1.2 §8.2 用例 5（`REQ-CLK-04`）。
- **真浏览器 CDP 标签页切换设计**：
  1. **真实节流环境**：以 `{ enableBackgroundThrottling: true }` 启动真实 Chrome，测试向页面注入独立的 `document.addEventListener('visibilitychange', ...)` 探针；
  2. **真实切后台与 3 秒冻结校验**：60fps 播至 `F300` 后，通过 CDP `Target.createTarget` + `Target.activateTarget` 真实切换至新空白标签页并保持 3000ms；校验主时钟进入 `PAUSED`、后台期间帧号零推进、且 `window.__VAC_TELEMETRY_SAMPLES__` 在后台期间增长严格为 `0`；
  3. **真实切回前台与 60 帧独立采样**：CDP 切回 Studio 标签页并恢复播放，测试独立采集连续 60 帧 `rAF` 音画误差 `e(t)`，断言 $\le 2$ 帧内恢复 `|e(t)| < 8.0ms` 且误差序列具备真实物理方差（`max - min > 0`）。
- **骨架期诚实失败**：在 `src/sync/visibilityGuard.ts` 尚未实现前，动态导入存在性门禁即诚实退出并输出 `FAILED (SKELETON_AUDIT_MODE)`。

---

## 三、骨架门禁执行说明
- `npm --prefix vac_studio run test:m1:3 -- --skeleton-audit`：校验 C1/C2 骨架均已武装（`skeletonArmed: true`），输出 `overallVerdict: "M1_3_GATE_FAILED"`，退出码 `0`。
- `npm --prefix vac_studio run test:m1:3`：标准门禁模式下因引擎未实现而诚实 `exit 1`。
- 遥测产物路径：`vac_studio/tests/m1_3_gate/m1_3_gate_summary.json` 与 `tests/m1_3_gate/m1_3_gate_summary.json`。
