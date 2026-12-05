# Video-as-Code Studio: M2 门禁正式验收交付报告

> **门禁代号**：`M2_DIFF_HEATMAP_TEMPLATE_ARMORY_AND_GUARD_E2E`  
> **治理标准**：ISO/IEC/IEEE 29148:2018 | PRD v2.1.2 §2.4, §6 RSK-08, §8.4 (TC-DIFF-01, TC-TPL-01) & M1.2 审计记账 #1/#3 (TC-INT-01)  
> **交付状态**：**3/3 全准则真实通过 (M2_GATE_PASSED) + 独立 Pro 模型对抗审计闭环**  
> **交付 Tag**：`m2-gate-delivery`  
> **一键复现**：`npm --prefix vac_studio run test:m2`

---

## 1. 三项硬核验收准则实测数据

| 准则 | 治理条款 | 目标预算 | 实测数据 | 判定 |
|---|---|---|---|---|
| **C1 (`TC-DIFF-01`)** | **PRD §2.4 & §8.4** | `1920×1080` 耗时 `<= 16.67ms`；$\|\bar{D} - 0.445602\| < 0.001$；背景 `alpha===0` 100%；位移边缘 `R>180 & alpha>0` 100% | **`6.247 ms`**；$\bar{D} = 0.445602$（误差 `0`）；背景透明 100%；边缘高亮 100%（4,000 px） | **PASSED ✅** |
| **C2 (`TC-TPL-01`)** | **PRD §1.1, RSK-08 & §8.4** | 独立磁盘模板数 `>= 280`；解析 `<= 200ms`；历史语法干跑通过；**损坏 TSX 负控被拒绝**；`src/` 递归 SHA-256 零变动 | **`287 / 287`** 匹配；**`25.515 ms`**；`MotionIR` v2.1.0 合法；负控 `REJECTED`；`src/` 递归哈希零变动 | **PASSED ✅** |
| **C3 (`TC-INT-01`)** | **M1.2 审计记账 #1/#3** | 经真实 WebSocket `/rpc` 走 Guard 全链路：`0`/`true` 回 `-32602`；不存在模板报错；动态节点回 `LOCKED`；`Scene01` 严格 `+1/-1` | 非法入参均被 `-32602`/错误码拦截（SHA 恒等）；`Scene02_Dynamic` 拦截零写盘；`Scene01 -> 285` 严格 `+1/-1` | **PASSED ✅** |

---

## 2. 独立多模型对抗审计闭环（Orchestrator Loop）

本次开发严格采用 **“主控构建 → 独立 `Pro` 模型对抗审计 → 整改销号 → 全量复测”** 闭环：

1. **初轮 `Pro` 审计捕获 4 项 `MUST_FIX` 并已全部修复**：
   - `measure_template_armory.ts` 改为独立读取磁盘目录计数、校验 `MotionIR` 全字段、增加损坏 TSX 负控用例与 `vac_studio/src/` 递归 SHA-256 树哈希；
   - `server/index.ts` 修复 `Number(true) === 1` 布尔强转漏洞（强制 `typeof === 'number'`），`null`/非对象 JSON-RPC 载荷统一返回 `-32600`，`templates.search`/`dryRun` 非法参数显式回 `-32602`（`/api/templates` 非法 `limit` 回 HTTP `400`）；
   - `server/template_armory/loader.ts` 移除未知 `templateId` 静默回退（显式抛错）、补齐 `searchCatalog` 的 `limit <= 0` 边界与 JSX 属性时长提取、改用真实 `import * as React` 兼容注入；
   - `src/components/stage/DiffOverlayBadge.tsx` 替换为真实位移块比对并渲染 `<canvas>` Turbo 热力图，移除 `App.tsx` 中硬编码 `287` 状态回退并接通卡片 `templates.dryRun` 点击调用。
2. **次级 `NOTE` 加固**：`diffEngine.ts` 增加端序检测、修复 `d3=16` 处 LUT 阶跃连续性并改用 `i * 4` 索引。

---

## 3. 全量回归门禁验证（6/6 全绿）

- `npm --prefix vac_studio run build` (`tsc && vite build`): **0 errors (6.06s)** ✅
- `npm --prefix vac_studio run test:m2`: **`M2_GATE_PASSED` (0.87s)** ✅
- `npm --prefix vac_studio run test:m1:2`: **`M1_2_GATE_PASSED` (3.65s)** ✅
- `npm --prefix vac_studio run test:ir`: **`IR_BRIDGE_ROUNDTRIP_PASSED (3/3)`** ✅
- `npm --prefix vac_studio run test:skills`: **`SKILLS_AUDIT_PASSED (5/5)`** ✅
- `npm --prefix vac_studio run test:net`: **`TC_NET_01_PASSED`** ✅
