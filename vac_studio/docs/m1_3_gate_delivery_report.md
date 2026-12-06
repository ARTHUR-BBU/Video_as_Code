# Video-as-Code Studio M1.3 门禁交付报告 (TC-SYNC-02 & TC-SYNC-03)

> **交付原则**：严格遵循 **PR-First 远端交付铁律 (Lesson B3)**、**零回声独立读回** 与 **真机 Chrome CDP 实测**。本报告仅记录实际运行与独立读回观测数据，不含本机盘符。

---

## 一、必修项闭环（响应 GLM/Eve v2 骨架有条件放行意见）

1. **必修 A：≥ 100 跨素材盲测随机释放点 + $\Delta t \le 1.0\text{ ms}$ 硬红线 (`vac_studio/tests/measure_scrub_diff_lock.ts`)**
   - 在锚点 $N = 450$（`00:00:07:30`）与回跳确定性校验（`[120, 899, 0, 450, 0, 450]`）基础上，新增 `mulberry32` 确定性随机盲测矩阵，覆盖 **3 套独立素材**（`asset_a_900f` 40 点、`asset_b_360f` 30 点、`asset_c_450f` 30 点，共 **100 点**）；
   - 每点均显式丢弃 `window.__VAC_SCRUB_TO_FRAME__()` 返回值，通过 Chrome CDP 独立解码 `#vac-ref-diff-canvas` 右上角 16-bit 光学条码、读回 Remotion 帧号、比对 `WebAudioMasterClock` 与 `canvas.dataset.ptsMs`，并校验全帧像素 `SHA-256` 零残帧复用。
2. **必修 B：Linux 无显卡容器 Software-GL 自动回退 (`vac_studio/tests/chrome_cdp_harness.ts`)**
   - 新增 `softwareGl` 选项，并在非 Windows 平台、`CI=true` 或 `VAC_CHROME_SOFTWARE_GL=1` 时自动摘除 `--use-gl=angle` / `--use-angle=d3d11` / `--in-process-gpu` 等硬件 GPU 标志，回退为 `--disable-gpu --no-sandbox --disable-dev-shm-usage`，消除无显卡 Linux 容器下的 Chrome 秒退风险。

---

## 二、核心工程实现

| 模块 | 路径 | 核心机制 |
|---|---|---|
| 逐帧擦洗与光学锁相控制器 | `vac_studio/src/sync/scrubDiffController.ts` | 跨素材切换与边界钳制；`clearRect` 零残留清屏；按 `(assetId, frame)` 确定性渲染几何条纹与 SMPTE 时间码，并在右上角烧录 16-bit MSB 光学条码与 `dataset.ptsMs` |
| 后台标签页节流与可见性守卫 | `vac_studio/src/sync/visibilityGuard.ts` | 监听原生 `document.visibilitychange`；进入 `hidden` 瞬间冻结 `WebAudioMasterClock` 与 Remotion 视口并挂起遥测采样队列（`bogusSamplesWhileHidden === 0`）；切回可见态后重校基线并平滑恢复 |
| Web Audio 主时钟增强 | `vac_studio/src/audio/WebAudioMasterClock.ts` | 采用 `Math.round(timeS * fps)` 将离散帧量化误差压入半帧以内；增加 `getState()`、`setTotalFrames()` 与平滑 vsync 对齐及 `>6ms` 相位锁定 |
| 视口与基准画布集成 | `vac_studio/src/App.tsx` | 挂载 `#vac-ref-diff-canvas`（320×180）并绑定 `scrubDiffController` 与 `visibilityGuard` 至主时钟与 Remotion 视口 |
| 真机 CDP 窗口最小化可见性切换 | `vac_studio/tests/chrome_cdp_harness.ts` / `vac_studio/tests/measure_visibility_throttle.ts` | 通过 `Browser.getWindowForTarget` + `Browser.setWindowBounds`（`minimized` ↔ `normal`）在 `--headless=new` 下真实触发 `document.hidden`（`false -> true -> false`）与原生 `visibilitychange` |

---

## 三、M1.3 真机 Chrome CDP 实测结果 (`M1_3_GATE_PASSED`)

### C1：`TC-SYNC-02` 逐帧擦洗与零误差时间冻结
- **锚点 $N = 450$ 光学读回 / Remotion 读回**：`450 / 450`
- **锚点时间切片差**（光学时钟 / 主时钟 / PTS）：`0 ms / 0 ms / 0 ms`（要求 `0.00 ms`）
- **光学时间码**：`'00:00:07:30'`
- **回跳像素 SHA-256 一致性 & 零残留**：`true`（`repeatMatch = true`）
- **跨素材盲测矩阵**：`100` 点 / `3` 素材，`maxΔf = 0`，`maxΔt = 0 ms <= 1.0 ms`，`staleResidualViolations = 0`
- **判定**：`PASSED`

### C2：`TC-SYNC-03` 后台标签页节流防抖与可见性恢复
- **真实原生 `visibilitychange` 事件**：`hidden = 1`，`visible = 1`
- **3000ms 后台隐藏期冻结**：`true`（`PAUSED` 且帧号零推进）
- **后台假性漂移样本**：`0`（要求 `0`）
- **切回前台恢复帧数**：`1` 帧（预算 $\le 2$ 帧）
- **恢复后 60 帧最大相位误差 $|e(t)|_{\max}$**：`6.1094 ms`（预算 $< 8.0\text{ ms}$，且具备真实物理方差 `variance = true`）
- **判定**：`PASSED`

---

## 四、全量回归验证表

| 门禁 / 套件 | 命令 | 结果 |
|---|---|---|
| 前端构建与类型检查 | `npm --prefix vac_studio run build` | **PASS**（`exit 0`） |
| M1.3 双流锁相与可见性门禁 | `npm --prefix vac_studio run test:m1:3` | **M1_3_GATE_PASSED**（`exit 0`） |
| M2 像素差分与模板库门禁 | `npm --prefix vac_studio run test:m2` | **M2_GATE_PASSED**（`exit 0`，`13.52ms` / `287/287` / `TC-INT-01`） |
| M1.2 AST 双向同步门禁 | `npm --prefix vac_studio run test:m1:2` | **M1_2_GATE_PASSED**（`exit 0`） |
| MotionIR 跨帧率往返回归 | `npm --prefix vac_studio run test:ir` | **IR_BRIDGE_ROUNDTRIP_PASSED**（`3/3`，`exit 0`） |
| 网络端口与 WS 握手回归 | `npm --prefix vac_studio run test:net` | **TC_NET_01_PASSED**（`exit 0`） |
| Skill 体系自动化审计 | `python skills/motion-video-director/scripts/audit_skills.py` | **SKILLS_AUDIT_PASSED**（`5/5`，`exit 0`） |
