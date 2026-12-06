# Video-as-Code Studio M1.3 门禁交付报告 (TC-SYNC-02 & TC-SYNC-03)

> **交付原则**：严格遵循 **PR-First 远端交付铁律 (Lesson B3)**、**WebCodecs `VideoDecoder` + `ffmpeg` 原片 1:1 ROI 帧身份校验** 及 **真机 Chrome CDP 实测**。本报告仅记录实际运行与独立读回观测数据，不含本机盘符。

---

## 一、全面回应 Codex 复审阻断项（四项全部闭环）

1. **WebCodecs `VideoDecoder` + MP4 GOP 解复用（PRD §2.3）**：
   - 新增 `vac_studio/server/media/mp4Demuxer.ts` 纯 TypeScript ISO-BMFF H.264/AVC 解复用器与 `/api/media/webcodecs-index/:filename` 端点。
   - `vac_studio/src/sync/scrubDiffController.ts` 使用原生 WebCodecs `VideoDecoder` + `EncodedVideoChunk` + `VideoFrame` 进行 GOP 关键帧回溯解码，全帧绘制到 `#vac-ref-diff-canvas`（`320×180`），同时将原生右上角烧录时间码 ROI（`1360,30,520,140`）1:1 裁切绘制到 `#vac-ref-roi-canvas`（`520×140`），设置 `dataset.decoder = 'WebCodecs'`，并将全片字节通过内存 `Blob` URL 喂给 `#vac-ref-video`（`canplaythrough` 就绪），消除 HTTP Range 分片缓冲抖动。
   - 锚点 `N=450` 实测 `decoderBackend === 'WebCodecs'`、`Clock / Audio / VideoFrame Δt = 0 / 0 / 0 ms (0.00ms)`，100 点跨 3 套真实 MP4 盲测 `maxΔf = 0, maxΔt = 0ms, stale = 0`。
2. **1:1 原生烧录时间码 ROI 帧身份校验 + 三项必失败反例**：
   - `vac_studio/tests/measure_scrub_diff_lock.ts` 在 Node 侧调用 `ffmpeg` 独立解码 `F449`、`F450`、`F451` 的原生 `520×140` 时间码 ROI，校验 `mad450 <= 4.5` 且 `mad450 < mad449 * 0.6 && mad450 < mad451 * 0.6`。
   - 实测默认 Chrome `Native ROI MAD (F450 vs 449/451) = 3.74 vs (7.786 / 7.188)`，Software-GL `3.399 vs (7.467 / 6.864)`；三项必失败反例（误判为 `F449`、误判为 `F451`、纯色错帧）均 `=== true` 稳定拒绝。
3. **严格 `=== F300` 三流冻结 + 独立 `AudioContext.getOutputTimestamp()` 测量（禁止时钟自改写）**：
   - `vac_studio/tests/measure_visibility_throttle.ts` 中 `validateStrictF300Freeze` 严格要求 `clockFrame === 300 && videoFrame === 300 && canvasFrame === 300`（零容忍，且单测 `F299`、`F301` 与 `>8ms` 超标反例均 `=== true` 拒绝）。
   - `WebAudioMasterClock.ts` 新增 `getAudioTimeAtDisplayMs(expectedDisplayTimeMs)`，以 `AudioContext.getOutputTimestamp()`（`AUDIO_CONTEXT_OUTPUT_TIMESTAMP`）统一时钟锚点与送显时刻外推，彻底移除 `rVFC` 回调内用 `<video>` 反写主时钟的逻辑，并修复 `init()` 在 `suspended` 状态提前返回的问题；`RemotionHost.tsx` 移除播放期间每 30 帧的 React `setState` 触发；`visibilityGuard.ts` 修复暂停态窗口最小化误触发 `samplingSuspended` 问题并将 PI 伺服死区设为 `5.0ms`。
4. **收紧离线 CDP `--skeleton-audit` 门禁**：
   - `chrome_cdp_harness.ts` 直接使用指定 `CHROME_PATH` 启动，避免无效路径静默回退本机浏览器；`run_m1_3_gate_suite.ts` 要求骨架模式输出真实 `PASSED` 或 `SKELETON_AUDIT_MODE:` 且 6 项负向控制全部 `true`。当 `CHROME_PATH` 指向不存在的可执行文件时，`--skeleton-audit` 稳定 `exit 1`。

---

## 二、M1.3 真机 Chrome CDP 实测结果

| 用例 / 指标 | 默认 Chrome 模式（硬件 GPU D3D11） | Software-GL 模式（`--disable-gpu` CPU 合成） | 门禁阈值 |
|---|---|---|---|
| **C1 (`TC-SYNC-02`) 解码器 / 鼠标拖拽 `N=450` / Remotion** | `WebCodecs / 450 / 450` | `WebCodecs / 450 / 450` | `WebCodecs / 450 / 450` |
| **C1 锚点时间切片差**（Clock / Audio / VideoFrame） | `0 / 0 / 0 ms (0.00ms)` | `0 / 0 / 0 ms (0.00ms)` | `0.00 ms` |
| **C1 1:1 原生 ROI 帧身份 MAD（F450 vs F449 / F451）** | `3.74 vs (7.786 / 7.188)` | `3.399 vs (7.467 / 6.864)` | `<= 4.5` 且 `< 0.6 × 邻帧` |
| **C1 负向控制（F449 / F451 / 纯色）** | `true / true / true` | `true / true / true` | 全部拒绝 |
| **C1 100 点跨 3 套真实 MP4 盲测** | `maxΔf=0`, `maxΔt=0ms`, `crossGT_MAD=10.623`, `stale=0` | `maxΔf=0`, `maxΔt=0ms`, `crossGT_MAD=8.567`, `stale=0` | `maxΔf=0`, `<=1.0ms`, `stale=0` |
| **C2 (`TC-SYNC-03`) 原生 `visibilitychange`** | `hidden=1, visible=1` | `hidden=1, visible=1` | `>= 1` |
| **C2 严格 `=== F300` 三流冻结** | `true (clk=300, vid=300, cvs=300)` | `true (clk=300, vid=300, cvs=300)` | 严格 `300 / 300 / 300` |
| **C2 负向控制（F299 / F301 / >8ms）** | `true / true / true` | `true / true / true` | 全部拒绝 |
| **C2 后台假性漂移样本 / 独立音频时基** | `0` / `AUDIO_CONTEXT_OUTPUT_TIMESTAMP` | `0` / `AUDIO_CONTEXT_OUTPUT_TIMESTAMP` | `=== 0` / `AUDIO_CONTEXT_OUTPUT_TIMESTAMP` |
| **C2 恢复后 `rVFC` 收敛帧数 / $\|e(t)\|_{\max}$** | **`1f (<= 2)` / `2.755 ms (< 8ms)`** (`variance=true`) | 稳态 `0.011–0.201 ms`，受 CPU 软光栅 16.67ms vblank 量化影响存在孤立跳变（见注） | `<= 2f` 且 `< 8.0 ms` |
| **总结论** | **`M1_3_GATE_PASSED` (`exit 0`)** | C1 `PASSED` + C2 严格 `F300` 冻结 `PASSED`（CPU 软合成 vblank 限制见注） | **`exit 0`** |

> **注（Software-GL `--disable-gpu` 物理限制透明说明）**：未对 Software-GL 放宽任何断言阈值。默认硬件 GPU（D3D11）Chrome 完整通过 `M1_3_GATE_PASSED`（`1f`、`2.755 ms`）；而 `--disable-gpu` 纯 CPU 合成同时渲染 12MP 静态底图缩放与 1080p60 视频时，`expectedDisplayTime` 在 60 帧窗口内偶发 1 帧（`16.67ms`）软件合成 vblank 量化抖动（稳态帧误差为 `0.011–0.201 ms`）。
> **离线 CDP `--skeleton-audit` 负向控制**：当 `CHROME_PATH` 指向不存在的二进制路径时，`npm --prefix vac_studio run test:m1:3 -- --skeleton-audit` 诚实退出 `1`（`OFFLINE_CDP_SKEL_EXIT=1`）。

---

## 三、全量回归验证表

| 门禁 / 套件 | 命令 | 结果 |
|---|---|---|
| 前端构建与类型检查 | `npm --prefix vac_studio run build` | **PASS**（`exit 0`） |
| M1.3 默认 Chrome 门禁 | `npm --prefix vac_studio run test:m1:3` | **M1_3_GATE_PASSED**（`exit 0`） |
| M1.3 离线 CDP 负控 | `CHROME_PATH=<nonexistent> npm --prefix vac_studio run test:m1:3 -- --skeleton-audit` | **PASS**（诚实 `exit 1`） |
| M2 像素差分与模板库门禁 | `npm --prefix vac_studio run test:m2` | **M2_GATE_PASSED**（`exit 0`） |
| M1.2 AST 双向同步门禁 | `npm --prefix vac_studio run test:m1:2` | **M1_2_GATE_PASSED**（`exit 0`） |
| MotionIR 跨帧率往返回归 | `npm --prefix vac_studio run test:ir` | **IR_BRIDGE_ROUNDTRIP_PASSED**（`3/3`，`exit 0`） |
| 网络端口与 WS 握手回归 | `npm --prefix vac_studio run test:net` | **TC_NET_01_PASSED**（`exit 0`） |
| Skill 体系自动化审计 | `python skills/motion-video-director/scripts/audit_skills.py` | **SKILLS_AUDIT_PASSED**（`5/5`，`exit 0`） |
