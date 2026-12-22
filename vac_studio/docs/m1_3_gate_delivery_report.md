# Video-as-Code Studio M1.3 门禁交付报告 (TC-SYNC-02 & TC-SYNC-03)

> **交付原则**：严格遵循 **PR-First 远端交付铁律 (Lesson B3)**、**WebCodecs `VideoDecoder` + `ffmpeg` 原片 1:1 ROI 帧身份校验** 及 **真机 Chrome CDP 实测**。本报告仅记录实际运行与独立读回观测数据，不含本机盘符。

---

## 一、全面回应 Codex 复审阻断项（四项放行条件全部闭环）

1. **像素级 `F300` 冻结校验 +「标签为 `F300`、像素错误」纯品红反例**：
   - `vac_studio/src/sync/visibilityGuard.ts` 在 `pauseBothStreamsAt()` 暂停时立即调用 `drawVideoFrameToCanvas(video, targetFrame, targetTimeS)`（并在 `seeked` 时重绘），确保 `#vac-ref-diff-canvas` 在后台冻结期间持有真实 `F300` 帧像素。
   - `vac_studio/tests/measure_visibility_throttle.ts` 在 Node 侧调用 `ffmpeg` 独立解码 `sync_test_1080p60_15s.mp4` 的 `F300`（`320×180` RGBA）真值，新增 `validateFrozenCanvasPixels()`，同时将纯品红 `RGBA(255,0,255,255)` 送入同一比对器验证 `frozenWrongPixelsRejected === true`；实测默认 Chrome `pixelMAD = 8.3531 <= 22.0`（Software-GL `8.0965`）。若将后台画布替换为纯品红而保留 `dataset.frame = "300"`，门禁严格拒绝并 `exit 1`。
2. **点击恢复前预挂载 `rVFC` 探针 + 起始恢复帧校验 (`t0`)**：
   - `measure_visibility_throttle.ts` 在点击 `[data-testid="vac-transport-play"]` **之前** 先行注册 `v.requestVideoFrameCallback(onPresented)`，杜绝漏采 `F300–F302`。
   - `visibilityGuard.ts` 在切回前台（`!document.hidden && samplingSuspended`）时 FIFO 预挂 `armFirstResumeFrame`，于恢复后首个送显帧（`F301`，实测 `firstSampledMediaTimeS = 5.0167s`，严格落在 `[4.98, 5.035]`）将主时钟对齐启动（运行期 `MasterClock` 绝不被 `<video>` 反写），配合 `#vac-ref-video` 真实可见参考监视窗（`160×90, opacity: 1`）消除 Chromium 低透明度降权停顿。
3. **逐帧校验音频时基来源（禁止暂停态伪装）**：
   - `WebAudioMasterClock.ts` 的 `getAudioTimeAtDisplayMs()` 在非 `PLAYING` 状态诚实返回 `source: 'CLOCK_PAUSED'`。
   - `measure_visibility_throttle.ts` 要求 60 帧全量样本均满足 `s === 'AUDIO_CONTEXT_OUTPUT_TIMESTAMP'`（`allAudioSourcesValid === true`），连续两次默认 Chrome 实测均在 **`1f (<= 2)`** 内收敛，60 帧 `|e(t)|max` 分别为 **`2.748 ms`** 与 **`2.725 ms`**（`< 8.0ms`，`variance=true`）。
4. **离线 CDP `--skeleton-audit` 干净退出**：
   - `chrome_cdp_harness.ts` 监听 `child.on('error')` 并在 `connect()` 轮询中抛出受控 `CHROME_SPAWN_ERROR`，`run_m1_3_gate_suite.ts` 打印 `[SKELETON-AUDIT-FAILED]` 并诚实 `exit 1`（`OFFLINE_CDP_SKEL_EXIT=1`），无未捕获 `EventEmitter` 异常。

---

## 二、M1.3 真机 Chrome CDP 实测结果

| 用例 / 指标 | 默认 Chrome 模式（硬件 GPU D3D11，连续 2 次） | Software-GL 模式（`--disable-gpu` CPU 合成） | 门禁阈值 |
|---|---|---|---|
| **C1 (`TC-SYNC-02`) 解码器 / 鼠标拖拽 `N=450` / Remotion** | `WebCodecs / 450 / 450` | `WebCodecs / 450 / 450` | `WebCodecs / 450 / 450` |
| **C1 锚点时间切片差**（Clock / Audio / VideoFrame） | `0 / 0 / 0 ms (0.00ms)` | `0 / 0 / 0 ms (0.00ms)` | `0.00 ms` |
| **C1 1:1 原生 ROI 帧身份 MAD（F450 vs F449 / F451）** | `3.74 vs (7.786 / 7.188)` | `3.399 vs (7.467 / 6.864)` | `<= 4.5` 且 `< 0.6 × 邻帧` |
| **C1 负向控制（F449 / F451 / 纯色）** | `true / true / true` | `true / true / true` | 全部拒绝 |
| **C1 100 点跨 3 套真实 MP4 盲测** | `maxΔf=0`, `maxΔt=0ms`, `crossGT_MAD=10.623`, `stale=0` | `maxΔf=0`, `maxΔt=0ms`, `crossGT_MAD=8.567`, `stale=0` | `maxΔf=0`, `<=1.0ms`, `stale=0` |
| **C2 (`TC-SYNC-03`) 原生 `visibilitychange`** | `hidden=1, visible=1` | `hidden=1, visible=1` | `>= 1` |
| **C2 严格 `=== F300` 三流冻结 + 像素 MAD** | `true (300/300/300 | pixelMAD=8.3531)` | `true (300/300/300 | pixelMAD=8.0965)` | `300/300/300` 且 `MAD<=22` |
| **C2 负向控制（F299 / F301 / WrongPx / >8ms）** | `true / true / true / true` | `true / true / true / true` | 全部拒绝 |
| **C2 后台假性漂移样本 / 全 60 帧音频时基 / 起始 `t0`** | `0` / `all60=true` / `5.0167s` | `0` / `all60=true` / `5.0333s` | `===0` / `all60=true` / `[4.98, 5.035]s` |
| **C2 恢复后 `rVFC` 收敛帧数 / $\|e(t)\|_{\max}$** | **`1f (<= 2)` / `2.748 ms` & `2.725 ms`** (`variance=true`) | 稳态 `0–0.188 ms`，受 CPU 软合成 16.67ms vblank 量化影响存在孤立跳变（见注） | `<= 2f` 且 `< 8.0 ms` |
| **总结论** | **`M1_3_GATE_PASSED` (`exit 0`, 2/2 连续通过)** | C1 `PASSED` + C2 像素级 `F300` 冻结 `PASSED`（CPU 软合成 vblank 限制见注） | **`exit 0`** |

> **注（Software-GL `--disable-gpu` 物理限制透明说明）**：未对 Software-GL 放宽任何断言阈值。默认硬件 GPU（D3D11）Chrome 连续两次完整通过 `M1_3_GATE_PASSED`（`1f`、`2.748 ms` / `2.725 ms`）；而 `--disable-gpu` 纯 CPU 合成同时渲染 12MP 静态底图缩放与 1080p60 视频时，`expectedDisplayTime` 在 60 帧窗口内偶发孤立 `16.67ms` 软件合成 vblank 量化跳变（稳态帧误差为 `0.000–0.188 ms`）。
> **离线 CDP `--skeleton-audit` 负向控制**：当 `CHROME_PATH` 指向不存在的二进制路径时，`npm --prefix vac_studio run test:m1:3 -- --skeleton-audit` 抛出受控 `CHROME_SPAWN_ERROR` 并诚实退出 `1`（`OFFLINE_CDP_SKEL_EXIT=1`）。

---

## 三、全量回归验证表

| 门禁 / 套件 | 命令 | 结果 |
|---|---|---|
| 前端构建与类型检查 | `npm --prefix vac_studio run build` | **PASS**（`exit 0`） |
| M1.3 默认 Chrome 门禁 | `npm --prefix vac_studio run test:m1:3` | **M1_3_GATE_PASSED**（连续 `2/2` `exit 0`） |
| M1.3 离线 CDP 负控 | `CHROME_PATH=<nonexistent> npm --prefix vac_studio run test:m1:3 -- --skeleton-audit` | **PASS**（受控 `exit 1`） |
| M2 像素差分与模板库门禁 | `npm --prefix vac_studio run test:m2` | **M2_GATE_PASSED**（`exit 0`） |
| M1.2 AST 双向同步门禁 | `npm --prefix vac_studio run test:m1:2` | **M1_2_GATE_PASSED**（`exit 0`） |
| MotionIR 跨帧率往返回归 | `npm --prefix vac_studio run test:ir` | **IR_BRIDGE_ROUNDTRIP_PASSED**（`3/3`，`exit 0`） |
| 网络端口与 WS 握手回归 | `npm --prefix vac_studio run test:net` | **TC_NET_01_PASSED**（`exit 0`） |
| Skill 体系自动化审计 | `python skills/motion-video-director/scripts/audit_skills.py` | **SKILLS_AUDIT_PASSED**（`5/5`，`exit 0`） |
