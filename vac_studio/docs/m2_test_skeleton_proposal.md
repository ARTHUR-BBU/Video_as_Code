# Video-as-Code Studio: M2 门禁测试骨架与遥测口径提案

> **门禁代号**：`M2_DIFF_HEATMAP_TEMPLATE_ARMORY_AND_GUARD_E2E`  
> **治理标准**：ISO/IEC/IEEE 29148:2018 | PRD v2.1.2 §2.4, §6 RSK-08, §8.4 (TC-DIFF-01, TC-TPL-01) & M1.2 审计记账 #1/#3 (TC-INT-01)  
> **执行铁律**：**测试骨架先行，先审骨架再放行采数据**；证据独立于被告；零本地盘符路径；远端 Tag + 不可变 Commit SHA 交付。

---

## 1. 三项硬核验收准则与独立证据设计

| 准则 | 治理条款 | 独立验证口径（不依赖引擎自报） | 判定红线 |
|---|---|---|---|
| **C1** | **PRD §2.4 & §8.4 `TC-DIFF-01`** | 构造两幅确定性 `1920×1080` RGBA 合成画布（`200×200` 几何块在 X 轴右移 `10px`，解析真值：位移边缘精确 `4,000 px`，理论 $\bar{D} = 0.445602$）；逐像素独立扫描引擎输出 `heatmapRgba` | 耗时 `<= 16.67ms`；$|\bar{D} - \bar{D}_{\text{expected}}| < 0.001$；背景/重叠区 `alpha === 0` 占 100%；位移边缘 `alpha > 0 && R > 180` 占 100% |
| **C2** | **PRD §1.1, RSK-08 & §8.4 `TC-TPL-01`** | 加载仓库内真实的 `openmotion_catalog_index.json`（287 套模板元数据），检索目标模板并对含历史语法的独立夹具 `template_legacy_sample.tsx` 做沙盒 Dry-Run，独立核验 `vac_studio/src/` 目录未被写入污染 | 模板数 `>= 280`；解析校验 `<= 200ms`；关键词检索命中；RSK-08 沙盒无报错产出 `MotionIR` 轨道 (`>= 1`)；`src/` 目录零污染 |
| **C3** | **Eve M1.2 审计记账 #1 & #3 `TC-INT-01`** | 拉起真实 `VacStudioDaemon` 并通过真实 WebSocket JSON-RPC 2.0 走 **Guard 全链路**（禁止直调 Emitter）：① 传 `newDurationInFrames=0` 必须回 `-32602`；② 传 `Scene02_Dynamic` 必须回 `OPAQUE_USER_CODE_LOCKED`；③ 传 `Scene01 -> 285` 必须回 `MUTATION_COMMITTED` | ①② 独立文件 SHA-256 严格零变动；③ 独立 `git diff --no-index --numstat` 严格 `+1/-1` 且仅命中 `Scene01`，`Scene02_Dynamic` 逐字保真 |

---

## 2. 交付真码清单（仓库相对路径）

- **C1 断言器**：`vac_studio/tests/measure_diff_heatmap.ts`
- **C2 断言器**：`vac_studio/tests/measure_template_armory.ts`
- **C2 历史语法夹具**：`vac_studio/tests/fixtures/template_legacy_sample.tsx`
- **C3 守护进程全链路集成断言器**：`vac_studio/tests/measure_guard_rpc_e2e.ts`
- **M2 总控套件**：`vac_studio/tests/run_m2_gate_suite.ts`（`--skeleton-audit` 退出码严格绑定 `skeletonArmed ? 0 : 1`）

---

## 3. 一键复现命令

```bash
git fetch origin --tags
git checkout m2-skeleton-delivery

# 1. 骨架武装自检（校验三套断言器、夹具与 Schema 均已武装，exit 0）
npm --prefix vac_studio run test:m2 -- --skeleton-audit

# 2. 正式门禁模式（C1/C2 引擎未装配前真实开火失败，exit 1；C3 实时验证 M1.2 守护进程全链路）
npm --prefix vac_studio run test:m2
```
