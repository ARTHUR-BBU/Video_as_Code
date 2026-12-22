# Video-as-Code Studio (VAC Studio) v1.0 交付级产品需求文档（`VAC_STUDIO_PRD_V3_DELIVERABLE_ZH.md`）

> **语言 / Language**：[English Edition](VAC_STUDIO_PRD_V3_DELIVERABLE.md) | **中文版**  
> **版本**：`v3.0.0-DELIVERABLE-SPEC`  
> **基线**：直接基于 [`VAC_STUDIO_PRD_V2_AUDIT_READY.md`](VAC_STUDIO_PRD_V2_AUDIT_READY.md) 演进，**M0–M4 已合并并在 `main@4ce0d776` 完成验证**。  
> **交互原型参考**：[`vac_studio/prototype/index.html`](vac_studio/prototype/index.html)（M5 正式开发前的 Stage-0 用户签字验收门禁）。  
> **治理规范**：严格遵循 [`VAC-STUDIO-DEV-CHARTER.md`](VAC-STUDIO-DEV-CHARTER.md)（固定 5 角色 Swarm 拓扑 + `gemini-4-carbon-medium` 独立审计 + 6 阶段“开发 → 审计 → UAT”闭环）。

---

## 1. 执行摘要与 M0–M4 基线

VAC Studio 是一款本地优先、确定性的 **Video-as-Code IDE 与动态图形工作站（Motion Graphics Studio）**，集成了帧级精准双流同步播放、双向 `Code ⇋ MotionIR ⇋ Timeline` AST 同步、实时 Anti-Slop `HB1–HB19` 遥测监控、Earshot 0.4 心理声学音效设计以及生产级视频渲染导出能力。

### 已交付能力（`main@4ce0d776`，M0–M4）
- **M0–M1（`test:m0`、`test:m1`、`test:m1:2`、`test:m1:3`、`test:net`）**：动态端口探测（`9720..9740`）、`.vac/runtime.json` 运行锁、WebSocket JSON-RPC 2.0 守护进程、Web Audio 硬件主时钟 + PI PLL 伺服（`TC-SYNC-01`：`max |ΔFrame| = 0`、`max |e(t)| < 8.0ms`、`RMS <= 3.5ms`）、Remotion/Vector 宿主容器以及五轨时间轴引擎。
- **M2（`test:m2`、`test:ir`）**：双向 `MotionIR ⇋ ts-morph AST` 保真 CST 发射器/解析器（区分 `MDZ` 可管辖区与 `OPAQUE_USER_CODE` 只读保护区）以及 OpenMotion 模板武器库集成。
- **M3（`test:m3`、`test:m3:earshot`、`test:m3:hud`）**：Earshot 0.4 心理声学提前量偏移（`-60ms..+42ms`）+ Stop-Down Notch（`-14.0 LUFS` BS.1770-4）音频桥接，以及实时 Anti-Slop `HB1–HB19` 遥测分析器。
- **M4（`test:m4`）**：真实浏览器 Studio 端到端集成，贯通实时 `AntiSlopHUD`、`EarshotBankPanel`、`VectorHost`/`SplitDiffView`、文件系统监听器与渲染前门禁（`HB17`/`HB18`/`HB19` 阻断）。

### v1.0 交付版（M5–M8）补齐目标
M0–M4 验证了底层引擎；**M5–M8 将 VAC Studio 打造为可正式交付、可日常高频使用的专业创作工具**：引入 **Apple Pro Apps × Antigravity IDE** 界面体系、真实磁盘项目工作区 + 实时代码同步编辑器 + AI 导演副驾驶（AI Director Copilot）、基于 FFmpeg/Remotion/HyperFrames 的生产级渲染导出管线，以及具备完整 CI 与用户 UAT 签收的桌面级打包交付。

---

## 2. 设计系统：Apple Pro Apps × Antigravity IDE 布局规范

M5–M8 的所有 UI 界面必须严格遵守 [`vac_studio/prototype/index.html`](vac_studio/prototype/index.html) 所确立的设计令牌（Design Tokens）与空间布局契约。

### 2.1 色彩与表面令牌（Color & Surface Tokens）

| 令牌名称（Token Name） | 色值 / 数值 | 语义用途 |
| :--- | :--- | :--- |
| `--vac-bg-obsidian` | `#0D0E11` | 根视口背景、舞台四周遮罩底色、最深下沉凹槽区 |
| `--vac-bg-surface` | `#14161B` | 主停靠面板（左侧抽屉、右侧检查器、时间轴停靠坞） |
| `--vac-bg-elevated` | `#1C1F26` | 交互卡片、胶囊标签、输入框、悬停态、浮层表面 |
| `--vac-glass-bg` | `rgba(20, 22, 27, 0.78)` | 悬浮顶部统一命令胶囊、模态弹窗、HUD 浮层 |
| `--vac-glass-blur` | `blur(20px)` | 毛玻璃悬浮控件强制使用的 `backdrop-filter` |
| `--vac-hairline` | `rgba(255, 255, 255, 0.08)` | 1px 结构分隔线、面板接缝、轨道泳道、卡片描边 |
| `--vac-hairline-strong` | `rgba(255, 255, 255, 0.14)` | 聚焦态输入框边框、Split Diff 激活分割线、播放头手柄 |
| `--vac-text-primary` | `#F5F5F7` | 主标签文字、当前激活文件名、舞台叠加文字 |
| `--vac-text-secondary` | `#98989D` | 面板标题、次级元数据、未激活标签页 |
| `--vac-text-tertiary` | `#636366` | 轨道标尺刻度、占位提示符、禁用态控件 |
| `--vac-blue` | `#0A84FF` | 主操作按钮（CTA）、选中态高亮环、播放头指示线、激活态活动栏图标 |
| `--vac-green` | `#30D158` | 守护进程 `CONNECTED`、渲染前门禁 `PASS`、CI/门禁通过、`-14.0 LUFS` 达标 |
| `--vac-amber` | `#FFD60A` | `OPAQUE_USER_CODE` 只读锁徽标、非阻断警告、心理声学偏移指示器 |
| `--vac-red` | `#FF453A` | 阻断级硬性禁令（`HB1–HB19`）、渲染前门禁 `BLOCKED`、渲染/AST 错误态 |

### 2.2 字体排版与等宽数字规范
- **UI 标题与正文**：`-apple-system, BlinkMacSystemFont, "SF Pro Display", "SF Pro Text", "Inter", "PingFang SC", "Microsoft YaHei", "Noto Sans SC", system-ui, sans-serif`。
- **代码、时间码与遥测数据**：`"SF Mono", ui-monospace, "JetBrains Mono", Menlo, Consolas, monospace`，并对所有帧计数器、SMPTE 时间码（`00:00:07:30`）、LUFS 响度表及像素差异读数（`D̄`）强制启用 `font-variant-numeric: tabular-nums`，确保 60Hz 实时刷新时数值零水平抖动。
- **字号层级**：微标签 `11px` 大写（`letter-spacing: 0.06em`、`font-weight: 600`），标准 UI `13px`，区块标题 `14px` 半粗体，舞台时间码读数 `15px` 等宽半粗体。

### 2.3 四区空间布局架构（Four-Zone Spatial Layout）

```text
┌───────────────────────────────────────────────────────────────────────────────────┐
│  ZONE 1: 顶部统一命令胶囊（48px，毛玻璃 blur 20px，居中悬浮胶囊）                   │
│  [项目切换] [模式: Stage|Split Diff|Code] [播放/帧步进] [EN|中文] [门禁] [导出]    │
├──┬──────────────────┬───────────────────────────────────────┬─────────────────────┤
│活│ ZONE 2:          │ ZONE 3A: 中央 16:9 舞台画布           │ ZONE 4:             │
│动│ 左侧可折叠抽屉   │  • Remotion / VectorHost / Split Diff │ 右侧可折叠面板      │
│栏│ (260px)          │  • 安全区与 Turbo 像素差异热力图叠加  │ (340px)             │
│  │  - 资源管理器    │  • 零抖动 60Hz 硬件主时钟             │  - 属性检查器       │
│  │  - 模板库 (287)  ├───────────────────────────────────────┤  - Anti-Slop HUD    │
│  │  - 音效库 (252)  │ ZONE 3B: 刚性五轨时间轴停靠坞         │  - AI 导演副驾驶    │
│  │                  │  • Scenes / Fragments / Carrier /     │  - 实时代码同步     │
│  │                  │    Audio Cues / Telemetry Violations  │                     │
└──┴──────────────────┴───────────────────────────────────────┴─────────────────────┘
```

- **可折叠人体工学**：左侧抽屉（`Cmd/Ctrl + B`）与右侧面板（`Cmd/Ctrl + Alt + B`）支持平滑折叠并将折叠状态持久化至 `localStorage`，在 1080p / 1440p / 4K 显示器上最大化中央 16:9 舞台可视面积且无任何布局溢出。
- **零廉价视觉堆砌（No Slop Chrome）**：杜绝装饰性渐变与多层阴影堆叠，严格执行 1px `rgba(255,255,255,0.08)` 极细分割线与 `4px / 8px / 12px` 圆角层级（融合 Apple Pro Apps 精密质感与 Antigravity IDE 信息密度）。

---

## 3. 完整功能规格（四区交互、双语规范与端到端用户旅程）

### 3.1 Zone 1 — 顶部统一命令胶囊（Top Unified Command Pill）
- **项目切换器与守护进程状态**：展示当前活动工作区名称、实时 WebSocket 状态徽标（`#30D158` `CONNECTED :9720`）以及快速打开项目弹窗。
- **分段视口模式切换**：在 `Stage`（纯净 16:9 合成画布）、`Split Diff`（可拖拽卷帘对比 + Turbo 像素差异热力图 `D(x,y)`）与 `Vector Sandbox`（确定性 `window.anim.seek(t)` iframe）之间瞬时切换。
- **走带控制与时钟集群**：播放/暂停（`Space`）、逐帧步进 `-1f / +1f`（`← / →`）、循环播放开关、FPS/BPM 胶囊（`60 FPS · 120 BPM`）以及等宽表格数字 SMPTE + 帧号读数（`F0450 · 00:00:07:30`）。
- **双语切换器（`EN | 中文`）**：顶部命令胶囊内置即时 `EN | 中文` 切换控件并持久化至 `localStorage`，无需刷新页面或中断播放即可实时切换全部界面文案。
- **渲染前门禁与导出按钮（Pre-Flight Gate & Export CTA）**：实时状态胶囊（`#30D158` `GATE READY` 或 `#FF453A` `N BLOCKERS`）紧邻 `#0A84FF` `Export` 导出按钮。当存在任意阻断级硬性禁令（`HB17`/`HB18`/`HB19`）时，点击 `Export` 将强制打开渲染前门禁检查抽屉而非启动渲染。

### 3.2 Zone 2 — 左侧活动栏（44px）与可折叠抽屉（260px）
- **资源管理器标签页（Explorer）**：展示当前 VAC 项目的真实磁盘目录树（`src/acts/*.tsx`、`MOTION.md`、`public/audio/*`、`package.json`），通过 `server/watcher.ts`（`chokidar`/文件系统监听）实时同步，并按文件标注 `@vac:managed` 与 `OPAQUE_USER_CODE` 徽标。
- **模板武器库标签页（Template Armory）**：支持搜索与标签筛选的 287 套 OpenMotion 模板浏览器（`openmotion_catalog_index.json`）。支持一键 `Dry-Run Validate` 干跑校验与 `Assemble into Project` 装配入项目（将场景注入 `src/acts/` 并同步更新 `MotionIR` 与时间轴轨道）。
- **Earshot 音效库标签页（Earshot Sound Bank）**：支持搜索的 252 个 Earshot 0.4 物理 SFX 生成器浏览器，支持 Web Audio 即时试听，支持拖拽或点击插入 Audio Cue 轨道并配置心理声学提前量 `offset_ms`（`-60ms..+42ms`）与 Stop-Down Notch 控制参数。

### 3.3 Zone 3 — 中央 16:9 舞台、Split Diff 与刚性五轨时间轴停靠坞
- **中央 16:9 舞台（Center 16:9 Stage）**：
  - 承载 `RemotionHost`（由 `AudioMasterClock` 帧控驱动）或 `VectorHost`（`anim.seek(t)`）。
  - `Split Diff` 叠加层支持可拖拽卷帘擦除、透明度混合以及 Turbo 热力图（`D(x,y) > 15`）并实时输出标量差异读数 `D̄`。
  - 完整保留 M1 的后台标签页防护机制（`visibilitychange` 自动冻结）。
- **刚性五轨时间轴停靠坞（Rigid 5-Track Timeline Dock）**：
  - 五大固定轨道：(1) `Scenes`（拖拽边缘可直接修改 MDZ 时长；`OPAQUE_USER_CODE` 显示 `🔒` 只读锁禁止拖拽覆盖），(2) `Fragments`（词数徽标），(3) `Carrier / Transitions`（`waterfall`、`rack_focus`、`zoom_through`），(4) `Audio Cues & Stop-Down Notch`（可视化展示 `-offset_ms` 提前量标记），(5) `Telemetry Violations`（可点击的 `#FF453A` 违规帧图钉，点击即跳转定位至问题帧）。
  - 支持平滑滚轮缩放至单帧刻度及 BPM 吸附开关。

### 3.4 Zone 4 — 右侧可折叠面板（检查器 / HUD / AI 导演 / 实时代码同步）
- **属性检查器标签页（Inspector）**：针对选中的 Scene、Fragment 或 Audio Cue 提供属性编辑（时长、转场类型、`offset_ms`、`bedDb`、设计令牌），直接绑定至 `MotionIR` 原子 AST 修补器。
- **Anti-Slop HUD 标签页**：60Hz 实时遥测卡片，持续监测 `HB1–HB19`（画面占比 `≥ 70%`、强调色面积 `≤ 8%`、`HB17` 文本弹簧过冲、`HB18` 30 帧静态死帧检测、`HB19` 侧链抽吸检测、瞬时/积分响度 `-14.0 ± 0.5 LUFS`）。
- **实时代码同步标签页（Live Code Sync）**：内嵌语法高亮代码编辑器，直接绑定当前激活的场景 `.tsx` / `MOTION.md` 文件。高亮标识 `@vac:managed` 区块，通过原子写入与 CST 保真在 `< 50ms` 内实时反映时间轴拖拽变更，并在按下 `Cmd/Ctrl + S` 后立即驱动时间轴与舞台刷新。
- **AI 导演副驾驶标签页（AI Director Copilot）**：上下文感知智能助手面板，实时获取当前 `MotionIR` 快照、当前帧号及激活的 `HB1–HB19` 违规项；输出结构化、可预览 Diff 的补丁建议（节奏微调、Earshot 音效落点、HB 违规修复），用户审阅后通过同一套原子 `MotionIR` AST 管线应用（绝不绕过 CST 只读保护）。

### 3.5 中英双语国际化规范（`EN / 中文`）
VAC Studio v1.0 必须全栈原生支持零刷新中英双语（`EN / 中文`）切换：
- **顶栏瞬时切换与持久化**：Zone 1（顶部统一命令胶囊）提供分段式 `EN | 中文` 切换控件，点击后即时切换当前语言环境（`< 16ms` 重绘，零播放卡顿），并通过 `localStorage` 跨刷新与跨会话持久化用户偏好。
- **全四区与模态弹窗 100% 覆盖**：所有面向用户的文本均须提供完整中英文对照，覆盖范围包括：
  - **Zone 1（顶部统一命令胶囊）**：项目切换标签、守护进程状态徽标、视口模式分段按钮、走带控制提示（Tooltips）、门禁状态胶囊及导出 CTA。
  - **Zone 2（左侧活动栏与可折叠抽屉）**：活动栏悬停提示、资源管理器标题与徽标、模板武器库搜索/筛选/操作按钮、Earshot 音效库控件。
  - **Zone 3（中央 16:9 舞台与刚性五轨时间轴）**：舞台叠加指示器、Split Diff 控件、轨道标签、吸附/缩放提示以及空态/错误态提示。
  - **Zone 4（右侧可折叠面板）**：检查器属性标签、**Anti-Slop HUD** 告警与规则释义、**实时代码同步**状态横幅与操作按钮、**AI 导演副驾驶**提示词、补丁 Diff 卡片与确认按钮。
  - **全局 Tooltips 与导出前门禁模态框（Export Pre-Flight Modal）**：所有悬停提示、阻断级违规诊断文案、编码/分辨率预设、渲染进度遥测标签及渲染完成摘要操作。
- **权威技术标识符保持原样**：机器校验的规则编号、错误码、令牌名与代码标识符（如 `HB1–HB19`、`HB12`、`HB17`、`HB18`、`HB19`、`EXIT_CODE_HB18_LIVING_HOLD_VIOLATION`、`--vac-*`、`@vac:managed`、`OPAQUE_USER_CODE`、SMPTE 时间码、`-14.0 LUFS` 及文件路径）在 `EN` 与 `中文` 两种模式下均必须保持权威英文原貌，确保审计日志与排障可追溯性。
- **零布局溢出铁律**：`EN` 与 `中文` 两套文案在所有固定宽度容器（44px 活动栏、260px 左侧抽屉、340px 右侧面板、48px 顶部命令胶囊、时间轴轨道头、导出前门禁弹窗）中均须严丝合缝，在 `1280×720`、`1920×1080` 与 `4K` 分辨率下实现零文字截断、零异常换行与零水平滚动溢出。

### 3.6 端到端用户旅程（End-to-End User Journeys）
1. **导入 / 创建**：用户运行 `npm run studio` → 打开已有本地项目或从模板武器库新建项目 → 守护进程将 `src/acts/*.tsx` 与 `MOTION.md` 解析为 `MotionIR`。
2. **时间轴 / 代码 / AI 协同编辑**：用户在时间轴拖拽修改场景时长（`< 50ms` 原子 AST 回写）、在实时代码同步页编辑自定义着色器/JSX（`OPAQUE_USER_CODE` 逐字节无损保留），或指令 AI 导演通过可预览 Diff 补丁修复 `HB18` 静态死帧问题。
3. **像素对比与 Earshot 混音母带**：用户切换至 `Split Diff` 核对参考视频的像素对齐度（`D̄`），添加带心理声学提前量（`-33ms`）的 Earshot 音效节点，并确认 `-14.0 LUFS` Stop-Down Notch 混音达标。
4. **渲染前门禁检查（Pre-Flight Gate）**：用户点击 `Export` → 渲染前门禁全面评估 `HB17`/`HB18`/`HB19`、响度规格与 AST 完整性；任何阻断项均精确高亮违规帧与规则并阻止导出，直至修复清零。
5. **生产级导出与成片核验**：门禁 `PASS` 后解锁渲染任务执行器 → 运行真实的 FFmpeg + Remotion/HyperFrames 无头导出（`MP4 H.264/H.265` 或 `ProRes 422 HQ`），向前端实时推送帧进度与 ETA，并在完成后提供应用内成片回放与输出目录打开功能。

---

## 4. 分阶段交付路线图、自动化验收门禁与用户 UAT 清单（M5 → M8）

> **前置条件**：在启动 M5 Wave-1 开发前，必须完成用户对 [`vac_studio/prototype/index.html`](vac_studio/prototype/index.html) 与本 PRD 的 Stage-0 签字确认。  
> **审计铁律**：以下每一个里程碑都必须在进入 Stage-5 用户 UAT 之前，通过 **`gemini-4-carbon-medium`** 执行的 Stage-3 独立审计以及 Stage-4 Linux CI 全绿验证。

---

### 里程碑 M5 — Apple × Antigravity 外壳与设计系统迁移
- **目标**：将 `vac_studio/src/` 全面迁移至获批的 Apple Pro Apps × Antigravity IDE 四区布局与精确设计令牌（`#0D0E11`、`#14161B`、`#1C1F26`、`blur(20px)`、`rgba(255,255,255,0.08)`、Apple 蓝/绿/琥珀/红、SF Pro / Mono 等宽表格数字），并同步交付全栈 `EN / 中文` 双语切换能力，同时保持全部 M0–M4 门禁 100% 通过。
- **范围**：
  - CSS 令牌体系（`vac_studio/src/index.css` / `tailwind.config.js`）、顶部统一命令胶囊、左侧可折叠活动栏与抽屉（`Explorer`/`Armory`/`Earshot`）、中央 16:9 舞台 + Split Diff + 刚性五轨时间轴停靠坞、右侧可折叠面板（`Inspector`/`HUD`/`Code`/`AI` 标签页）。
  - 中英双语国际化运行时（顶栏 `EN | 中文` 即时切换 + `localStorage` 持久化），完整覆盖全 4 个 UI 分区、Tooltips、HUD 告警、AI 导演与导出前门禁弹窗，具备中文字体回退且在双语模式下均零布局溢出。
  - 键盘快捷键（`Space`、`←/→`、`Cmd/Ctrl+B`、`Cmd/Ctrl+Alt+B`）及 1080p / 1440p / 4K 响应式适配。
- **自动化验收门禁（`npm run test:m5` + M0–M4 全量回归）**：
  - 所有既有 `test:m0` 至 `test:m4` 100% 通过，零阈值妥协。
  - 真实 Chrome CDP 计算样式校验：精确核对根背景/面板/分割线/强调色令牌、`1280×720` 与 `1920×1080` 下零水平溢出、面板折叠状态持久化以及 `0` 控制台/页面报错。
  - 中英双语 CDP 门禁：在 Zone 1 切换 `EN ↔ 中文`，验证页面重载后 `localStorage` 持久化生效，核验全 4 个 UI 分区、Tooltips、HUD 告警、AI 导演及导出前门禁弹窗的本地化完整性，并断言在 `1280×720` 与 `1920×1080` 下双语模式均零布局溢出。
- **M5 用户 UAT 验收清单（Stage 5）**：
  - [ ] 运行 `cd vac_studio; npm run studio` 并在 Chrome 中打开终端输出的 `http://127.0.0.1:<port>` 地址。
  - [ ] 确认黑曜石深色表面 `#0D0E11` / `#14161B`、毛玻璃顶部命令胶囊与锐利 1px 分割线与获批的 `vac_studio/prototype/index.html` 高度一致。
  - [ ] 切换折叠左侧抽屉（`Ctrl+B`）与右侧面板（`Ctrl+Alt+B`），确认中央 16:9 舞台平滑延展且无裁切或横向滚动条。
  - [ ] 点击顶栏 `EN | 中文` 切换按钮，确认全 4 个 UI 分区、Tooltips、HUD 告警、AI 导演与导出前门禁弹窗瞬时切换且无任何布局溢出；刷新页面确认所选语言通过 `localStorage` 持久保留。
  - [ ] 拖拽时间轴并按 `Space` 播放，确认 SMPTE 时间码与 HUD 数值稳如磐石（等宽数字、零水平抖动）。
  - [ ] 在顶部命令胶囊中切换 `Stage` ↔ `Split Diff` ↔ `Vector Sandbox`，确认画面实时渲染正常且渲染前门禁徽标响应灵敏。

---

### 里程碑 M6 — 真实项目工作区、实时代码编辑器与 AI 导演副驾驶面板
- **目标**：将资源管理器、实时代码同步编辑器与 AI 导演副驾驶面板接入真实磁盘项目文件，打通完整的双向 `Code ⇋ MotionIR ⇋ Timeline` 同步闭环。
- **范围**：
  - **工作区与资源管理器 API**：打开/切换本地 VAC 项目、浏览真实目录树、通过 `server/watcher.ts` 实时响应外部编辑热重载。
  - **实时代码同步编辑器（Live Code Sync）**：真实文件读写与语法高亮、`@vac:managed` 行号槽标识、`Cmd/Ctrl+S` 原子保存、冲突检测，以及 `< 50ms` 时间轴拖拽 → 代码视图实时映射（绝不改动 `OPAQUE_USER_CODE`）。
  - **AI 导演副驾驶面板（AI Director Copilot）**：结构化提示词与上下文构建器（`MotionIR` + 当前帧 + 激活的 `HB1–HB19` 违规项）、Diff 预览卡片，以及走经校验的 `MotionIR` AST 发射器的一键 `Apply Patch` / `Revert`（当未配置外部 LLM 密钥时，提供确定性、无 Mock 的本地规则修复引擎兜底）。
- **自动化验收门禁（`npm run test:m6` + M0–M5 全量回归）**：
  - 往返端到端 CDP 测试：在时间轴修改场景时长 → 验证磁盘文件 Diff 与实时代码编辑器在 `< 50ms` 内更新；在代码编辑器修改代码并保存 → 验证时间轴与舞台同步刷新；验证 `OPAQUE_USER_CODE` 注释/着色器逐字节零改动。
  - 对抗性负向对照：在代码编辑器中注入动态表达式 `durationInFrames={calc()}` → 验证时间轴拖拽手柄自动锁定并显示 `🔒` 徽标，拒绝 GUI 覆盖写入。
  - AI 导演补丁测试：构造 `HB18` 静态死帧违规 → 生成结构化修复补丁 → 验证 Diff 预览正确且应用后违规数归 `0`。
- **M6 用户 UAT 验收清单（Stage 5）**：
  - [ ] 在左侧资源管理器打开真实项目并依次点击 `src/acts/*.tsx` 与 `MOTION.md`，确认右侧实时代码同步页加载真实磁盘文件内容。
  - [ ] 在时间轴拖拽受管辖的场景条，观察代码编辑器中对应的 `durationInFrames` 数值实时跳变，且周围注释与缩进分毫不差。
  - [ ] 在代码编辑器中修改常量并按 `Ctrl+S`，确认时间轴长度与 16:9 舞台画面立即同步更新。
  - [ ] 在代码编辑器中将某时长改为动态函数调用并保存，确认时间轴自动展示 `🔒` 只读锁并阻止拖拽覆盖。
  - [ ] 在存在 HUD 告警的帧打开 AI 导演标签页，预览建议补丁 Diff 并点击 `Apply`，确认告警彻底消除。

---

### 里程碑 M7 — 生产级渲染与导出管线
- **目标**：交付受渲染前门禁严格管控的真实端到端生产级视频渲染能力（FFmpeg + Remotion/HyperFrames 无头捕获），支持实时任务遥测与应用内成片回放。
- **范围**：
  - **渲染任务执行器（`server/render_pipeline.ts`）**：真实任务队列，执行无头帧/视频渲染 + Earshot 音频混流（经 `-14.0 LUFS` BS.1770-4 校验），输出 `MP4 (H.264/BT.709)` 或 `ProRes 422 HQ`。
  - **严格渲染前门禁强制执行**：服务端与客户端双重强制执行 `HB17`/`HB18`/`HB19` 与 AST 完整性校验；若在存在阻断级违规时绕过前端直接调用导出 API，服务端必须返回 HTTP `422` / JSON-RPC 错误。
  - **导出模态框与进度流**：分辨率（`1080p`/`4K`）、帧率（`30`/`60`）、编码预设、输出路径（符合工作区/临时目录治理规范）、WebSocket 实时进度条（帧进度 `k/N`、渲染 FPS、预计剩余时间 ETA、取消按钮）。
  - **输出成片回放**：渲染完成后展示汇总卡片（文件大小、时长、实测 LUFS）、内嵌 `<video>` 核验播放器以及“打开输出目录”快捷操作。
- **自动化验收门禁（`npm run test:m7` + M0–M6 全量回归）**：
  - 真实端到端渲染测试：产出非空可播放 `.mp4` 文件并通过 `ffprobe` 校验（精确宽高、CFR 恒定帧率总帧数、音轨存在、时长合法）。
  - 对抗性负向对照：注入 `HB17`、`HB18` 或 `HB19` 违规时直接调用 `render.start` RPC → 验证守护进程硬性阻断导出且产出零文件产物。
  - 任务取消测试：渲染中途执行取消 → 验证子进程 FFmpeg/Chromium 彻底退出，且 `D:\VacTemp` 临时目录合规释放（符合 `vacTemp` 策略）。
- **M7 用户 UAT 验收清单（Stage 5）**：
  - [ ] 故意触发一项 `HB17` 或 `HB18` 违规后点击 `Export`，确认导出被拦截并给出清晰的帧号/规则诊断信息。
  - [ ] 修复违规直至顶部命令胶囊显示 `GATE READY`（`#30D158`），打开导出弹窗，选择 `1080p 60fps H.264 MP4` 并点击 `Start Render`。
  - [ ] 观察导出面板中实时帧进度、渲染 FPS 与 ETA 平滑刷新。
  - [ ] 渲染完成后，在成片预览卡片中直接播放生成的 `.mp4`，确认音画同步且画面锐利无瑕疵。
  - [ ] 再次发起一次渲染并在中途点击 `Cancel`，确认立即中止且系统内无残留孤儿 `ffmpeg`/浏览器进程。

---

### 里程碑 M8 — 桌面端打包、全链路 E2E 打磨、CI 扩容与 v1.0 候选发布版
- **目标**：打包 VAC Studio 以实现丝滑的本地桌面一键启动，扩容 GitHub Actions Linux CI 以完整覆盖 M3–M7 测试套件，完成可访问性与性能打磨，并交付 v1.0 用户 UAT 候选发布版（RC）。
- **范围**：
  - **桌面打包与一键启动器**：生产构建产物（`npm run build` 由守护进程同源托管于 `127.0.0.1:<port>`，零 Vite 开发服务器依赖）+ 获批的桌面启动封装（Windows 快捷方式/包装器或 Tauri/Electron 外壳），配备完善的优雅退出钩子（`SIGTERM`/`SIGINT` 自动清理 `vacTemp` 与全部子进程）。
  - **GitHub Actions Linux CI 扩容**：更新 `.github/workflows/`，使 Linux CI 完整执行 `npm run build` + `test:m0`、`test:m1`、`test:m2`、`test:m3`、`test:m4`、`test:m5`、`test:m6`、`test:m7`（CI Runner 预装无头 Chromium 与 FFmpeg）。
  - **性能与健壮性打磨**：冷启动 `≤ 1.5s`、客户端 RSS `≤ 512 MB`、守护进程 RSS `≤ 256 MB`、零未捕获异常、断网环境下离线稳定运行。
- **自动化验收门禁（`npm run test:m8` + 全量 M0–M8 回归 + Linux CI 全绿）**：
  - 打包生产模式端到端测试（`npm run studio -- --prod`）在真实 Chrome CDP 下全链路通关（打开 → 编辑 → Diff → 渲染前门禁 → 导出），零开发服务器依赖。
  - GitHub Actions Linux CI 工作流在 `origin/main` 100% 全绿，且未关闭 CI Issue 数为 `0`（`gh issue list --state open`）。
  - 由 `gemini-4-carbon-medium` 签署 `PASSED` 的完整独立审计报告 `reports/audits/v1_0_rc_independent_*/AUDIT_VERDICT.md`。
- **M8 用户 UAT 验收清单（Stage 5 — v1.0 正式发布签收）**：
  - [ ] 在断网状态下以打包生产模式启动 VAC Studio（一键桌面启动器 / `npm run studio -- --prod`），验证纯离线可用性。
  - [ ] 端到端走完完整 5 步创作旅程：创建/打开项目 → 通过时间轴 + 实时代码 + AI 导演协同编辑 → 检查 Split Diff 与 Earshot 音效节点 → 通过渲染前门禁 → 导出并回放最终 `.mp4`。
  - [ ] 正常关闭应用，核验 `D:\VacTemp` 无泄漏的活动锁目录，且无孤儿 Chrome / Node / FFmpeg 进程残留。
  - [ ] 确认 `main` 分支 GitHub Actions Linux CI 徽标全绿，正式签收 **VAC Studio v1.0 发布版**。
