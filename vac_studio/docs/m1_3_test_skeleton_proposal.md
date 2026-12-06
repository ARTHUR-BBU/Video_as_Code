# M1.3 验收测试骨架方案与 P0 Linux CI 守卫修复说明 (TC-SYNC-02 & TC-SYNC-03)

> **交付原则**：遵循「测试骨架先行、先审骨架再放行实现」与 **PR-First 远端交付铁律 (Lesson B3)**。本阶段仅提交 M1.3 测试骨架（含诚实 `FAILED (SKELETON_AUDIT_MODE)` 遥测基线）以及 M2 审计发现的 **P0 Linux ESM 入口守卫缺陷全量修复**；`src/sync/*` 业务引擎待外部审计组（GLM/Eve）签字放行后再行实现。

---

## 一、P0 结构性缺陷修复：全量 15 个测试文件跨平台 ESM 入口守卫

在 M2 审计过程中，外部审计组在 Linux 沙箱复现并捕获了一个隐蔽缺陷：此前 `vac_studio/tests/*.ts` 使用了 Windows 专属的 ESM 自调用入口守卫：
```ts
if (import.meta.url === `file:///${process.argv[1].replace(/\\/g, '/')}`)
```
当在 Linux/Ubuntu Runner 上以相对路径（如 `npx tsx tests/run_m2_gate_suite.ts`）或以 `/` 开头的绝对路径调用时，该表达式恒为 `false`，导致测试套件**一帧不跑即静默 `exit 0`**。

### 修复清单
1. **全量统一**：已将 `vac_studio/tests/` 下全部 **15 个**脚本（含 `run_m1_gate_suite.ts`、`run_m1_2_gate_suite.ts`、`run_m2_gate_suite.ts` 及 12 个独立基准/集成脚本）统一替换为跨平台标准守卫：
   ```ts
   import { pathToFileURL } from 'node:url';
   import path from 'node:path';

   if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href)
   ```
2. **对齐 `measure_guard_rpc_e2e.ts` 注释与断言**：补充真实 `newDurationInFrames: -5`（断言 `-32602`）与原始 `'null'` JSON-RPC 载荷（断言 `-32600`）负控用例。
3. **沉淀工程教训 B5**：已写入 `skills/motion-video-director/references/evolution-and-lessons-learned.md` 并完成双端同步，强制要求提交前以**相对路径**实测唤醒输出。
4. **CI Workflow 说明**：因本地凭证不具备 GitHub `workflow` scope，`.github/workflows/ci.yml` 未在本次 PR 中直接修改；合入后可在 GitHub Web UI 中按需追加 `test:m2` 与 `test:m1:3`。

---

## 二、M1.3 测试骨架契约（PRD v2.1.2 §8.2 用例 4 & 用例 5）

### C1：`TC-SYNC-02` 逐帧擦洗与零误差时间冻结 (`vac_studio/tests/measure_scrub_diff_lock.ts`)
- **对标条款**：PRD v2.1.2 §8.2 用例 4（`REQ-CLK-03`）。
- **独立真值与断言**：
  - 驱动多点跳变序列 `[120, 899, 0, 450]`，最终锁定整数帧 $N = 450$（$7.500\text{ s}$）。
  - 断言 `refDecoderFrame === 450` 且 `remotionViewportFrame === 450`。
  - 断言双流物理时钟时间切片差 `clockDeltaMs === 0`（严格 $\Delta t = 0.00\text{ ms}$）。
  - 测试独立计算 SMPTE 60fps 时间码 `'00:00:07:30'` 与帧签名 `FRAME_SIG_450_00:00:07:30`，校验无 `[0, 120, 899]` 历史帧残留或 B 帧预测混淆。
- **挂钩目标**：`../src/sync/scrubDiffController.js`（当前未实现，诚实返回 `FAILED` 与哨兵值 `-1`）。

### C2：`TC-SYNC-03` 后台标签页节流防抖与可见性恢复 (`vac_studio/tests/measure_visibility_throttle.ts`)
- **对标条款**：PRD v2.1.2 §8.2 用例 5（`REQ-CLK-04`）。
- **独立真值与断言**：
  - 60fps 播放推进至 `F300`（5.0s）后触发 `onVisibilityChange(true)`，并模拟后台 3 秒降频节流打点（+1000ms、+2000ms、+3000ms）。
  - 断言进入后台瞬间主时钟与视频同步冻结在 `F300`（`frozenAtFrame300 === true`）。
  - 断言后台期间遥测采样队列挂起，零假性漂移样本入队（`bogusSamplesWhileHidden === 0`）。
  - 切回前台 `onVisibilityChange(false)` 后，断言在 $\le 2$ 帧内恢复锁相且最大相位误差 $|e(t)| < 8.0\text{ ms}$。
- **挂钩目标**：`../src/sync/visibilityGuard.js`（当前未实现，诚实返回 `FAILED` 与哨兵值 `-1`）。

### 主控套件：`vac_studio/tests/run_m1_3_gate_suite.ts`
- `npm --prefix vac_studio run test:m1:3 -- --skeleton-audit`：校验两套骨架均已武装（`skeletonArmed: true`），输出 `overallVerdict: "M1_3_GATE_FAILED"`，退出码 `0`。
- `npm --prefix vac_studio run test:m1:3`：标准门禁模式下因引擎未实现而诚实 `exit 1`。
- 遥测产物路径：`vac_studio/tests/m1_3_gate/m1_3_gate_summary.json` 与 `tests/m1_3_gate/m1_3_gate_summary.json`。
