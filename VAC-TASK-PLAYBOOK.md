# VAC Task Playbook (任务圣经)

> **定位 / Purpose**: VAC Studio 及通用工程项目的「人机协同与多 Agent 自治发令手册」。适用于 **Coordinator 自我拆解派单** 与 **用户直接发令协作**。
> **关联文档**: 制度细则见 [`VAC-STUDIO-DEV-CHARTER.md`](VAC-STUDIO-DEV-CHARTER.md)、强制红线见 [`AGENTS.md`](AGENTS.md)、跨项目可复用技能见 [`skills/vac-project-autopilot/SKILL.md`](skills/vac-project-autopilot/SKILL.md)。

---

## 一、7 条核心人机协同法则 (7 Core Agent-Collaboration Laws)

1. **Law 1 — 完整问题 + 可量化 Pass List，开放实现路径 (Full Problem + Measurable Pass List, Open Implementation)**
   - 发令时讲清楚「为什么做、用户痛点、硬约束、可量化验收清单（Pass List）」，而不是逐行指定怎么写代码。
   - Pass List 必须可机检或可客观核对（命令退出码、数值阈值、DOM 状态、截图对比），给 Agent 留出寻找最优架构解的空间。

2. **Law 2 — 视觉问题直接给图，先对齐差异再动手 (Direct Visual Inputs + "Tell Me What Doesn't Match Up")**
   - 凡涉及 UI 布局、动效曲线、组件样式、原型交互，直接提供草图、截图或红笔圈注图，不要用大段纯文字空描视觉。
   - 发令时先要求 Agent **「先告诉我你看到哪些地方对不上 (Tell me what doesn't match up)」**，确认视觉理解一致后再改代码。

3. **Law 3 — 视觉/原型两轮精修法 (2-Round Visual Iteration: Draft → Critique → Polish)**
   - **Round 1 (Draft)**: 快速跑通完整结构和交互骨架，出真实渲染截图或可点击原型。
   - **Round 2 (Critique → Polish)**: 基于真实截图/接触表做逐项挑刺（层级、留白、对比度、动效节奏），集中一次精修到位，拒绝无止境的零碎微调。

4. **Law 4 — 盘中改需求锁定法 (Mid-Flight Requirement Change Locking)**
   - 开发或验收中途调整需求时，必须显式声明两条锁定约束：
     1. **「未圈注 / 未提及区域保持原样 (Keep unmarked unchanged)」**——防止顺手改坏已有模块；
     2. **「先前 Pass List 依然有效 (Prior Pass List stands)」**——新改动不得回归已有验收项。

5. **Law 5 — 显式测试深度分级 (Explicit Test-Depth Tiers: Light / Standard / Heavy)**
   - 每次派单必须显式标注测试档位，避免小改动跑重度全套浪费额度，也避免核心改动漏跑回归：

   | Tier | 适用场景 (Scope) | 必跑验证 (Required Verification) | 是否需独立审计 (Independent Audit) |
   | :--- | :--- | :--- | :--- |
   | **`Light`** | 文案、文档、纯样式微调、低风险单文件小修 | `tsc --noEmit` / 单文件 lint / 针对性单测 | 否（自检证据即可） |
   | **`Standard`** | 常规功能迭代、模块重构、Bug 修复 | `npm run build` + 本模块单测/契约测试 + 相邻回归门禁 | 视影响范围可选 |
   | **`Heavy`** | 里程碑合入 (`main`)、核心引擎/协议/安全/渲染管线变更 | 100% 全量构建 + M0–M(N) 全回归 + 真实 Chrome CDP E2E + 对抗负例 + Linux CI | **必须**（`gemini-4-carbon-medium` 独立审计 `PASSED`） |

6. **Law 6 — 独立专家子代理评审 + 独立思考原则 (Independent Expert Critique + Independent Thinking)**
   - 里程碑与高风险变更必须由独立只读专家子代理（固定 **`gemini-4-carbon-medium`**）在隔离工作树中执行对抗性审查与零回声验证。
   - **独立思考原则 (Evidence Over Bot Deference)**：无论是 AI Reviewer、CI Bot 还是子代理提出的异议，都**绝不盲从**。必须用源码、实测日志、规格文档独立核实：有实证则立即修，属误报则附实证反驳并记录理由。

7. **Law 7 — 实时预览 vs 离线渲染边界 + 基线先行量化 (Real-Time vs Offline Rendering & Baseline-First Quantification)**
   - 明确区分 **实时交互预览 (Real-Time Preview)**（追求低延迟响应、可降采样代理）与 **离线成片渲染 (Offline Final Render)**（追求帧级精确、零丢帧、满画质/声学达标），禁止混用指标。
   - 任何性能优化必须 **基线先行 (Baseline First)**：先测并记录优化前 P50/P95/FPS/耗时/内存，再做单变量优化，最后用同环境同脚本复测对比，无量化收益不合入。

---

## 二、3 条日常执行铁律 (3 Operational Clauses)

1. **独立思考，实证为王 (Independent Thinking — Evidence Over Bot Deference)**：不盲从任何未经复现或未经源码核验的 Bot/审查意见；所有采纳或驳回均须给出命令输出或代码行号证据。
2. **显式测试分级 (Explicit Test-Depth Tiering)**：每张任务卡/Worker Brief 必须标明 `Test Tier: Light | Standard | Heavy`，按档位执行，禁止降档偷工或无脑满跑。
3. **范围外发现文末登记 (Out-of-Scope Findings Logged Without Unsolicited Edits)**：执行过程中发现与当前任务无关的坏味道、潜在 Bug 或优化点，**禁止顺手修改**，统一登记在交付报告末尾的 `Out-of-Scope Findings` 清单中，交由 Coordinator 或用户后续排期。

---

## 三、6 套黄金发令模板 (6 Golden Task Templates)

> 可直接复制给 Coordinator、Feature Worker，或由用户填写关键项后发令。

### 模板 1：新功能 / 里程碑启动卡 (New Feature / Milestone Kickoff Card)
```markdown
## [Kickoff] <功能/里程碑名称>
- **Goal & Why**: <一句话业务目标与解决的核心痛点>
- **Scope & File Ownership**: <允许修改的目录/文件；明确禁止触碰的共享文件>
- **Test Tier**: `Standard` | `Heavy`
- **Pass List (可量化验收清单)**:
  1. <可机检指标 / 命令退出码 / 契约断言>
  2. <真实交互流 / 边界负例验证>
  3. <既有回归套件 100% 通过>
- **Non-Goals (明确不做)**: <本次范围外事项>
- **Implementation Freedom**: 在不违反 AGENTS.md / 架构红线前提下，自行选择最优实现方案。
```

### 模板 2：视觉 / 原型 / 动效两轮精修卡 (Visual / Prototype / Motion 2-Round Polish Card)
```markdown
## [Visual 2-Round] <页面/原型/镜头名称>
- **Visual Inputs**: <附截图 / 草图 / 参考图 / 红笔圈注路径>
- **Test Tier**: `Light` | `Standard`
- **Round 0 Alignment**: 动手前先列出「你看到哪些地方对不上 (What doesn't match up)」与修改计划，对齐后再编码。
- **Round 1 (Draft)**: 跑通完整布局/动效骨架并输出真实截图或接触表。
- **Round 2 (Critique → Polish)**: 针对视觉层级、对比度、对齐、节奏自查挑刺并集中精修一轮。
- **Pass List**:
  1. <布局/像素/帧率/无溢出/无白屏断言>
  2. <视觉对比图或原型链接已交付>
```

### 模板 3：盘中改需求 / 红笔圈注锁定卡 (Mid-Flight Requirement Change / Markup Card)
```markdown
## [Delta Change] <变更标题>
- **Base Commit / State**: `<branch>@<sha>`
- **Visual / Text Markups**: <仅修改的圈注点 1、2、3>
- **Locking Rules (强制锁定)**:
  - **Keep unmarked unchanged**: 未圈注/未提及的布局、逻辑与文案保持原样，禁止顺手重构。
  - **Prior Pass List stands**: 原有全部 Pass List 验收项必须继续 100% 通过。
- **Test Tier**: `Light` | `Standard`
- **Delta Pass List**:
  1. <新增/变更点可验证结果>
```

### 模板 4：性能优化基线对比卡 (Performance Optimization Card)
```markdown
## [Perf] <目标链路：实时预览 / 离线渲染 / 启动耗时>
- **Rendering Mode**: `Real-Time Preview` | `Offline Render` (禁止混用指标)
- **Baseline First (先测基线)**:
  - 复现命令/脚本: `<exact command>`
  - 基线指标 (优化前): `<FPS / P50 / P95 / Total ms / Peak MB>`
- **Target Pass List**:
  1. 目标指标达到 `<具体数值阈值>`
  2. 功能与画质/精度零回归（严禁放宽任何 QA 阈值）
- **Test Tier**: `Standard` | `Heavy`
- **Delivery**: 必须附同环境同命令的 Before / After 对比表。
```

### 模板 5：疑难 Bug 第一性原理根因排查卡 (Complex Bug First-Principles Root-Cause Card)
```markdown
## [Root-Cause] <故障现象简述>
- **Minimal Repro**: <稳定复现步骤或失败命令>
- **Expected vs Actual**: <预期行为 vs 实际报错/现象>
- **First-Principles Mandate**:
  1. 先定位第一性原理根因（给出精确代码行/调用栈/状态机证据），禁止表面打补丁或加 `sleep` 掩盖。
  2. 先写能稳定复现该 Bug 的回归测试（红），修复后再验证转绿。
  3. 对任何外部/Bot 建议保持独立核实，只认实证。
- **Test Tier**: `Standard` | `Heavy`
- **Out-of-Scope**: 排查顺带发现的其他问题仅记在文末 `Out-of-Scope Findings`，不顺手改。
```

### 模板 6：快速微调 / 省额轻修卡 (Fast Minor Fix / Quota-Saving Card)
```markdown
## [Fast Fix] <单一小改动标题>
- **Exact Change**: <1–3 句说清改动内容与目标文件>
- **Test Tier**: `Light`
- **Verification**: 仅运行 `<单文件 tsc / lint / 单测命令>`，不跑重型全量 E2E。
- **Constraints**: 严格限定在指定文件内；发现范围外问题仅在回复末尾列出。
```

---

## 四、交互式关键决策闸门协议 (Interactive Decision Protocol)

在关键闸门——**Stage 0 原型/PRD 定稿**、**重大架构权衡 (Architecture Trade-offs)**、**Stage 5 用户 UAT 验收**——Coordinator 必须遵守「先拟最优稿，再做高杠杆选择题」协议：

1. **Draft Optimal Brief First (先拟最优方案)**: Coordinator 先独立完成调研，起草一份默认可直接执行的「最优启动方案 / Kickoff Brief」，不要把空白问卷抛给用户。
2. **High-Leverage Questions Only (只问高杠杆问题)**: 过滤掉可由工程最佳实践直接拍板的细节，仅提炼 1–3 个真正影响产品方向、视觉取舍或成本边界的关键决策点。
3. **Structured Multiple-Choice with `(Recommended)` First (结构化多选，推荐项置顶)**:
   - 每个问题提供 2–3 个清晰互斥选项，**首项标注 `(Recommended)`** 并附一句话权衡理由（收益 / 代价）。
   - 允许用户用最简口令确认（如「全选推荐」或「1A 2B」），确认后立即锁定 Pass List 进入执行，不再反复打断。

---

## 五、快速落地检查表 (Quick Dispatch Checklist)

- [ ] 问题背景 + 可量化 Pass List 是否已写清？
- [ ] 是否已标注 `Test Tier: Light | Standard | Heavy`？
- [ ] 视觉类任务是否附了真实图/圈注，并要求先对齐差异？
- [ ] 盘中改需求是否显式声明了「未圈注不变 + 先前 Pass List 依然有效」？
- [ ] 范围外发现是否约定仅登记在文末，不顺手修改？
- [ ] 里程碑/高风险合入是否已排定 `gemini-4-carbon-medium` 独立审计？
