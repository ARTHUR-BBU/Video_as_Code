# Video-as-Code Studio M1.3 门禁交付报告 (TC-SYNC-02 & TC-SYNC-03)

> **交付原则**：严格遵循 **PR-First 远端交付铁律 (Lesson B3)**、**真实 MP4 解码与 `ffmpeg` 独立像素真值比对** 及 **真机 Chrome CDP 双模式实测（默认模式 + Software-GL 模式）**。本报告仅记录实际运行与独立读回观测数据，不含本机盘符。

---

## 一、全面回应 Codex 审计退回意见（复审放行条件逐条闭环）

1. **修复用户真实入口（`PlayheadCanvas` -> `handleSeek` & `[data-testid="vac-transport-play"]`）**：
   - `vac_studio/src/App.tsx`：`handleSeek` 已直连 `scrubDiffController.scrubTo(bounded)`；`RigidTimeline` 的 `onPlayPause` 已直连 `visibilityGuard.togglePlayback()`；挂载清理函数同步 `delete` 全部新增 `window.__VAC_*` 测试钩子。
   - `TC-SYNC-02` 锚点 `N=450` 通过真实 Chrome CDP 鼠标按下/拖动/释放 `[data-testid="vac-playhead-canvas"]` 驱动，不再依赖测试专属注入通道。
   - `TC-SYNC-03` 通过真实点击 `[data-testid="vac-transport-play"]` 按钮启动并恢复双流播放。
2. **接入 3 套真实 MP4 原片与独立 `ffmpeg` 真值像素比对 + 必失败反例**：
   - `vac_studio/server/index.ts` 新增 `/api/media/sync-assets/:filename`（支持 HTTP `206 Partial Content` Range 请求与 CORS），白名单服务 `tests/tc_sync_01/` 下 3 套权威原片（`60fps 900f`、`24fps 360f`、`30fps 450f`）。
   - `vac_studio/src/sync/scrubDiffController.ts` 驱动真实 `<video id="vac-ref-video">` 解码并将真实视频帧绘制到 `#vac-ref-diff-canvas`（彻底移除此前人造几何条纹），对非整数毫秒帧（如 `43/24`）施加 `+0.2ms` 容器 PTS 对齐微偏置。
   - `vac_studio/tests/measure_scrub_diff_lock.ts` 在 Node 侧调用 `ffmpeg` 从磁盘原片独立解码 `320x180` RGBA 真值帧，与浏览器 `#vac-ref-diff-canvas.getImageData()` 逐像素比对（`N=450` MAD = `7.95 <= 22`；跨 3 套原片 9 点抽检最大 MAD = `8.567 <= 22`）。
   - **必失败反例（Negative Control）**：将纯色画布送入同一套 `ffmpeg` 像素比对器，测得 MAD = `119.065 > 30`，稳定触发拒绝（`negativeControlRejected === true`）。
3. **后台三流同帧冻结与真实 `rVFC` 双流恢复测量 + 去除时钟自扭曲**：
   - 移除 `WebAudioMasterClock.ts` 中 `>6ms` 自扭曲逻辑，保持 1.0x 单调递增；`RemotionHost.tsx` 移除与主时钟竞态的 `player.play()`。
   - `visibilityGuard.ts` 采用 `TC-SYNC-01` 权威 PI 伺服参数（`Kp = 6.0, Ki = 0.8, rateBounds = [0.95, 1.05], antiWindup = [-0.02, 0.02]`），对参考视频设置 `preservesPitch = false` 消除 `playbackRate` 调节时的 WSOLA 音频缓冲冲刷抖动，遥测队列设置环形上限 `MAX_TELEMETRY_SAMPLES = 10000`。
   - `TC-SYNC-03` 实测时钟、`<video>`、`#vac-ref-diff-canvas` 三流同步冻结（无漂移），后台 3000ms 采样增量 `0`，切回前台点击真实播放按钮后通过 `video.requestVideoFrameCallback()` 实测双流误差在 **1 帧**内恢复至 `< 8.0ms`。
4. **收紧 `--skeleton-audit` 与双模式实测**：
   - `run_m1_3_gate_suite.ts` 收紧 `skeletonArmed` 契约校验（强校验 `readbackChannel`、`driver`、`negativeControlRejected` 与 `frozenStrictlyAt300`）。
   - `chrome_cdp_harness.ts` 支持非 Windows / `CI=true` / `VAC_CHROME_SOFTWARE_GL=1` 自动切换 Software-GL。

---

## 二、M1.3 真机 Chrome CDP 实测结果 (`M1_3_GATE_PASSED`)

| 用例 / 指标 | 默认 Chrome 模式 | Software-GL 模式 (`VAC_CHROME_SOFTWARE_GL=1`) | 门禁阈值 |
|---|---|---|---|
| **C1 (`TC-SYNC-02`) 真实鼠标拖拽 `N=450` / Remotion** | `450 / 450` | `450 / 450` | 严格 `450 / 450` |
| **C1 锚点时间切片差**（Clock / Audio / Video PTS） | `0 / 0 / 0 ms` | `0 / 0 / 0 ms` | `0.00 ms` |
| **C1 `ffmpeg` 原片像素真值 MAD (`N=450`)** | `7.95` | `7.95` | `<= 22.0` |
| **C1 纯色错误画面反例（Negative Control）** | MAD `119.065`（已拒绝） | MAD `119.065`（已拒绝） | `> 30.0` 且拒绝 |
| **C1 100 点跨 3 套真实 MP4 盲测** | `maxΔf=0`, `maxPTSΔt=0.1997ms`, `crossGT_MAD=8.567`, `stale=0` | `maxΔf=0`, `maxPTSΔt=0.1997ms`, `crossGT_MAD=8.567`, `stale=0` | `maxΔf=0`, `<=1.0ms`, `stale=0` |
| **C2 (`TC-SYNC-03`) 原生 `visibilitychange`** | `hidden=1, visible=1` | `hidden=1, visible=1` | `>= 1` |
| **C2 三流冻结锁相（Clock / Video / Canvas）** | `296 / 296 / 296` | `295 / 295 / 295` | 三流同帧冻结 |
| **C2 后台 3000ms 假性漂移样本** | `0` | `0` | `=== 0` |
| **C2 真实播放按钮恢复后 `rVFC` 收敛帧数** | `1` 帧 | `1` 帧 | `<= 2` 帧 |
| **C2 恢复后 60 帧 `rVFC` $\|e(t)\|_{\max}$** | `0.886 ms` (`variance=true`) | `1.674 ms` (`variance=true`) | `< 8.0 ms` 且具物理方差 |
| **总结论** | **`M1_3_GATE_PASSED`** | **`M1_3_GATE_PASSED`** | **`exit 0`** |

---

## 三、全量回归验证表

| 门禁 / 套件 | 命令 | 结果 |
|---|---|---|
| 前端构建与类型检查 | `npm --prefix vac_studio run build` | **PASS**（`exit 0`） |
| M1.3 双模式 Chrome CDP 门禁 | `npm --prefix vac_studio run test:m1:3` | **M1_3_GATE_PASSED**（默认 + Software-GL 均 `exit 0`） |
| M2 像素差分与模板库门禁 | `npm --prefix vac_studio run test:m2` | **M2_GATE_PASSED**（`exit 0`） |
| M1.2 AST 双向同步门禁 | `npm --prefix vac_studio run test:m1:2` | **M1_2_GATE_PASSED**（`exit 0`） |
| MotionIR 跨帧率往返回归 | `npm --prefix vac_studio run test:ir` | **IR_BRIDGE_ROUNDTRIP_PASSED**（`3/3`，`exit 0`） |
| 网络端口与 WS 握手回归 | `npm --prefix vac_studio run test:net` | **TC_NET_01_PASSED**（`exit 0`） |
| Skill 体系自动化审计 | `python skills/motion-video-director/scripts/audit_skills.py` | **SKILLS_AUDIT_PASSED**（`5/5`，`exit 0`） |
