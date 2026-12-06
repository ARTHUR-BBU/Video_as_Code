# Video-as-Code Studio 第三方审计交接书（致 Codex 审计官）

> **交接对象**：Codex（接替前任第三方审计官 GLM / Eve）  
> **仓库地址**：`https://github.com/ARTHUR-BBU/Video_as_Code`  
> **当前待审分支**：`feat/m1-3-skeleton-and-linux-fix`  
> **待审代码交付 Tag**：`m1-3-gate-delivery`（已按 Codex 复审放行条件全量整改并更新指向最新交付提交）  
> **PR / Compare 审阅链接**：`https://github.com/ARTHUR-BBU/Video_as_Code/compare/main...feat/m1-3-skeleton-and-linux-fix`

---

## 一、交接背景与审计铁律

1. **审计官定位**：你作为独立第三方质量闸门审计官（接替积分耗尽的 GLM / Eve），对开发侧交付的 **测试骨架** 与 **门禁实测** 拥有一票否决权。
2. **零信任原则（证据独立于被告）**：
   - 不采信开发侧交付报告中的任何数字，必须拉取远端最新代码后**先读测试、再读实现、独立复跑**；
   - 严防「剧场式测试」：禁止 `?? target` 回声兜底、禁止测试消费引擎自报返回值、禁止纯 Node 模拟浏览器事件、禁止常量/无方差误差序列、禁止未绑定退出码的 `--skeleton-audit`。
3. **术语边界**：只有第三方独立复核（即你与前任 GLM/Eve、仓库技能外审豆包）称为「**审计**」；开发侧内部的多模型交叉检查仅称「**内部预审**」。
4. **PR-First 交付铁律（Lesson B3）**：所有待审交付必须推送到远端特性分支并附 PR/Compare 链接与不可变 Commit SHA；严禁直接推 `main` 跳过外审。

---

## 二、仓库正源与历史闸门签字台账

### 正源规范与经验库
- **PRD 正源**：`VAC_STUDIO_PRD_V2_AUDIT_READY.md`（PRD v2.1.2）
- **工程教训库**：`skills/motion-video-director/references/evolution-and-lessons-learned.md`（覆盖路由契约 `A1–A6`、反剧场与交付纪律 `B1–B5`、音画物理质检 `C1–C2`）

### 已签字合入 `main` 的历史里程碑

| 里程碑 | 验收范围 | 签字 Tag / Commit | 状态 |
|---|---|---|---|
| **M0** | 冷启动与端口碰撞回退（`TC-NET-01`, `TC-NET-02`） | `m0-gate-delivery` (`dcbb2b2`) | 已签字 |
| **M1.1** | 五轨刚性时间轴、播放头零帧差、Web Audio 主时钟（`TC-M1-SEEK`, `TC-M1-DRIFT`, `TC-SYNC-01`） | `m1-1-gate-delivery` (`0b6b200`) | 已签字 |
| **M1.2** | MotionIR AST 双向同步（MDZ 单行补丁、UZ 保真、动态表达式只读保护：`TC-AST-01/02/03`） | `m1-2-gate-delivery` (`f9b8cf2` + `093db6e`) | 已签字 |
| **M2** | 像素差分热力图、287 模板库沙盒干跑、Live WS Guard E2E（`TC-DIFF-01`, `TC-TPL-01`, `TC-INT-01`） | `m2-gate-delivery` (`bc67738`) | 已签字 |

---

## 三、当前待审标的：M1.3 门禁交付（`TC-SYNC-02` & `TC-SYNC-03`）

### 演进链（可在 `feat/m1-3-skeleton-and-linux-fix` 完整追溯）
1. **`49eb7b7`**：修复 `vac_studio/tests/` 15 个测试文件的 Windows-only ESM 入口守卫（解决 Linux CI 空转绿灯 P0 漏洞），沉淀教训 B5，提交 M1.3 v1 骨架（被 Eve 以“存在自报回声”退回）。
2. **`0794a9a` (`m1-3-skeleton-delivery`)**：彻底重写 M1.3 v2 零回声骨架（丢弃 `scrubTo()` 返回值，改由 Chrome CDP 解码 `#vac-ref-diff-canvas` 右上角 16-bit 光学条码 + 全帧 SHA-256；真 Chrome CDP 切标签页触发 `visibilitychange`），并补齐 `vac_studio/server/studio_launcher.ts` 最后一处 ESM 守卫。Eve 搭建对抗靶场双向验证通过，**有条件放行**，提出两项必修：
   - **必修 A**：将 `TC-SYNC-02` 扩充至 $\ge 100$ 个跨素材随机盲测释放点 + $\Delta t \le 1.0\text{ ms}$ 硬红线；
   - **必修 B**：为 `ChromeCdpHarness` 增加无显卡 Linux 容器 Software-GL 自动回退。
3. **`0a6af2f`（M1.3 初版，已被 Codex `REJECTED`）**：曾使用合成画布条纹、未接入真实用户 `handleSeek` / 播放按钮入口，且存在时钟 `>6ms` 自扭曲。
4. **`m1-3-gate-delivery`（本次复审交付）**：按 Codex 复审放行条件全量整改：
   - `vac_studio/server/index.ts` 新增 `/api/media/sync-assets/:filename` Range HTTP 端点，真实服务 `tests/tc_sync_01/` 3 套原片（60fps/24fps/30fps）；
   - `App.tsx` 将 `handleSeek` 与 `RigidTimeline` `onPlayPause` 分别直连 `scrubDiffController` 与 `visibilityGuard`，并在卸载时清理全部新增全局钩子；
   - `TC-SYNC-02` 改为真实鼠标拖拽 `[data-testid="vac-playhead-canvas"]` 至 `N=450`，Node 侧独立 `ffmpeg` 解码 RGBA 像素比对（MAD `7.95 <= 22`），保留纯色错误画面必失败反例（MAD `119.065 > 30` 已拒绝），并完成 100 点跨 3 套真实 MP4 盲测；
   - `TC-SYNC-03` 改为点击真实 `[data-testid="vac-transport-play"]` 按钮，移除时钟 `>6ms` 自扭曲与 `RemotionHost` 竞态 `player.play()`，采用 `TC-SYNC-01` 权威 PI 伺服（`Kp=6.0, Ki=0.8` + `preservesPitch=false`）与 `MAX_TELEMETRY_SAMPLES=10000` 环形队列上限；
   - **默认 Chrome（`0.886ms`）与 `VAC_CHROME_SOFTWARE_GL=1`（`1.674ms`）均双双跑通 `M1_3_GATE_PASSED`**。

---

## 四、Codex 独立审计 SOP（按序执行）

### Step 1：核对 PRD 原文条款
阅读 `VAC_STUDIO_PRD_V2_AUDIT_READY.md` §8.2（第 565–580 行）：
- **用例 4 (`TC-SYNC-02`)**：暂停态快速拖动并在 $N = 450$（`7.500s` / `00:00:07:30`）释放，WebCodecs 与 Remotion `seekTo(450)` 时间切片 $\Delta t = 0.00\text{ ms}$，时间码一致，零历史帧/预测帧残留。
- **用例 5 (`TC-SYNC-03`)**：60fps 播放至 `F300`（`5.0s`）切换后台标签页触发 `visibilitychange`，停留 3 秒期间主时钟与视频冻结在 `F300` 且采样队列挂起（零假性漂移样本），切回前台恢复后 $\le 2$ 帧内 $|e(t)| < 8.0\text{ ms}$。

### Step 2：核验骨架期诚实失败基线
检查 Tag `m1-3-skeleton-delivery` (`0794a9a`) 下的 `vac_studio/tests/m1_3_gate/m1_3_gate_summary.json`：确认在 `src/sync/*` 未实现前，`overallVerdict === "M1_3_GATE_FAILED"` 且 `skeletonArmed === true`，排除先写死绿灯再补代码的时序造假。

### Step 3：逐行代码审查与反剧场扫描
重点审查以下 7 个核心文件（比对 `git diff main...0a6af2f3a7682b862a91b882edda93a3cb71afea`）：
1. `vac_studio/tests/measure_scrub_diff_lock.ts`：确认显式丢弃 `__VAC_SCRUB_TO_FRAME__` 返回值，独立解码 16-bit 光学像素块，校验 `N=450` 零差与 3 素材 100 点跨素材盲测（`maxΔf === 0`、`maxΔt <= 1.0ms`、`staleResidualViolations === 0`）。
2. `vac_studio/tests/measure_visibility_throttle.ts`：确认测试注入独立 `document.addEventListener('visibilitychange', ...)` 探针，通过 `setWindowState('minimized' / 'normal')` 真实触发浏览器后台切换与 3000ms 隐藏窗口，并独立采集 60 帧恢复误差 `e(t)` 与物理方差（`max - min > 0`）。
3. `vac_studio/tests/chrome_cdp_harness.ts`：确认 `enableBackgroundThrottling` 摘除了 3 个防节流参数；`useSoftwareGl` 在非 Windows / `CI=true` / `VAC_CHROME_SOFTWARE_GL=1` 下回退 `--disable-gpu --no-sandbox --disable-dev-shm-usage`。
4. `vac_studio/src/audio/WebAudioMasterClock.ts`：重点审视 `Math.round(timeS * this.fps)`、vsync 原点对齐及 `> 6ms` 相位锁定逻辑是否真实合理、无作弊钳制。
5. `vac_studio/src/sync/scrubDiffController.ts`：确认无残留清屏（`clearRect`）、按 `(assetId, frame)` 确定性绘图、右上角 16-bit MSB 光学条码编码正确。
6. `vac_studio/src/sync/visibilityGuard.ts`：确认 `document.hidden === true` 时立即挂起采样并冻结时钟与视口，切回前台时重校基线。
7. `vac_studio/src/App.tsx`：确认 `#vac-ref-diff-canvas` 挂载与控制器生命周期清理无内存泄漏。

### Step 4：沙箱独立复跑验证
```bash
# 若在无显卡 Linux 容器内运行，先指定 Chromium 并开启 Software-GL
export CHROME_PATH=/usr/bin/chromium   # 按实际路径调整
export VAC_CHROME_SOFTWARE_GL=1

# 1. 构建与类型检查
npm --prefix vac_studio run build

# 2. M1.3 门禁实测（相对路径调用，顺带验证 Lesson B5 Linux 守卫）
(cd vac_studio && npx tsx tests/run_m1_3_gate_suite.ts)

# 3. 历史门禁防回归（凡动时钟底层必跑）
npm --prefix vac_studio run test:m2
npm --prefix vac_studio run test:m1:2
npm --prefix vac_studio run test:ir
npm --prefix vac_studio run test:net
python3 skills/motion-video-director/scripts/audit_skills.py
```

### Step 5：账本与报告对账
核对 `vac_studio/tests/m1_3_gate/*.json`、`tests/m1_3_gate/*.json` 与 `vac_studio/docs/m1_3_gate_delivery_report.md`，注意你本机复跑的 `|e(t)|max` 等物理耗时数字应与提交版存在合理的机器差异（如开发侧为 `6.1094ms`），这正是真实测量的特征。

### Step 6：出具审计裁定
给出明确裁定结论：**`PASSED`（签字同意合入 `main`）** / **`CONDITIONAL`（附必修项）** / **`REJECTED`（附具体证据与打回原因）**。

---

## 五、已知环境约束与后续路线

1. **`.github/workflows/ci.yml` 权限约束**：本地凭证缺少 GitHub `workflow` scope，无法通过 `git push` 修改 `.github/workflows/ci.yml`。PR 合入 `main` 后，由仓库管理员在 GitHub Web UI 中按需将 `test:m2` 与 `test:m1:3` 加入 CI。
2. **后续里程碑（M3：HUD 实时监控面板 + Earshot 音频引擎）**：待你签字放行 M1.3 合入 `main` 后，开发侧将继续沿用「先交 M3 测试骨架并经你审计放行 → 再实现编码与采集实测 → PR-First 提交终审」闭环推进。
