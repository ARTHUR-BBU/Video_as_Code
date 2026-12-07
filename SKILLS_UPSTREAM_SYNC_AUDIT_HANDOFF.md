# Codex 独立复审交接报告（v4 终审放行版）：上游 Skill 维护通道与 `ibelick/skills` 整合

- **交付分支**：`feat/skills-upstream-sync-and-ibelick`
- **基线分支**：`main` (`2d795cc`)
- **交付标签**：`skills-upstream-sync-delivery`
- **PR 对比链接**：https://github.com/ARTHUR-BBU/Video_as_Code/compare/main...feat/skills-upstream-sync-and-ibelick
- **隔离声明**：本交付全程在独立 worktree 完成，**未修改**暂停中的 M1.3 分支（`feat/m1-3-skeleton-and-linux-fix`）。

---

## 一、 针对 CONDITIONAL 唯一待放行项的闭环整改

- **问题根因**：`absorbed-rules`（`fixing-motion-performance`）在合并进 `skills/motion-video-director/SKILL.md` 后运行 `upgrade fixing-motion-performance --accept-staged` 时，只更新了 `fixing-motion-performance.upstream_digests`，未同步刷新被吸收目标所属条目（`motion-video-director`）的 `file_digests["SKILL.md"]`，导致随后的 `audit_skills.py` A7 报摘要不匹配并触发回滚。
- **整改实现**（[sync_upstream_skills.py](file:///F:/Video_as_Code_skills_sync/skills/motion-video-director/scripts/sync_upstream_skills.py)）：
  - 在 `cmd_upgrade --accept-staged` 的 `mode == "absorbed-rules"` 分支中，同步遍历 `entry["absorbed_into"]` 命中的所有本地条目，自动重算并刷新其对应 `file_digests[rel_f]` 与 `last_upgraded_at`。
  - 保留原有的原子事务保护：先落盘再跑 `audit_skills.py`，若合并前未改本地文件则 `[REFUSED]` 退出 `1`，若审计失败或异常则 `[ROLLBACK]` 逐字节恢复 `upstreams.lock.json` 并保留暂存目录，退出 `1`。

### 新增 E2E 实测结果
- `fixing-motion-performance` 暂存后未合并直接 `--accept-staged` → `[REFUSED]` 退出 `1`，锁与暂存均保留。
- 破坏 `motion-video-director/SKILL.md` frontmatter 后 `--accept-staged` → `[ROLLBACK]` 退出 `1`，锁逐字节恢复，暂存保留。
- 正常合并更新 `motion-video-director/SKILL.md` 后 `--accept-staged` → 退出 `0`，同时刷新 `fixing-motion-performance` 与 `motion-video-director` 摘要，清理暂存目录，且 `audit_skills.py` 通过 `SKILLS_AUDIT_PASSED (6/6)`。

---

## 一、 针对 v2 复审 3 项阻断的整改闭环

| v2 阻断项 | 整改措施 | 关键文件 |
| :--- | :--- | :--- |
| **1. 旧版两字段暂存绕过验收 + 审计启动异常改写锁** | ① `--accept-staged` 强制校验 `_staging_meta.json` 必须包含完整 4 字段（`latest_sha`、`upstream_digests`、`pre_stage_local_digests`、`upstream_changed_files`），旧版或不完整元数据直接 `[REFUSED]` 退出 `1`。<br>② `save_lock` 与 `run_audit` 整体包裹 `try/except`，无论是审计退出非零还是抛出 `OSError` 等启动异常，均原子回滚 `upstreams.lock.json` 并保留暂存目录，退出 `1`。 | [sync_upstream_skills.py](file:///F:/Video_as_Code_skills_sync/skills/motion-video-director/scripts/sync_upstream_skills.py) |
| **2. A7 未校验 `version` / `last_checked_at` 类型与 `upstream.branch` 最小长度** | 新增纯标准库递归 JSON Schema 校验器 `validate_json_schema`，在 `verify_lockfile` 中完整执行 `skills-upstreams.v1.json` 全部 `type`（区分 `bool` 与 `int`）、`enum`、`minLength`、`pattern`、`minItems`、`required`、`additionalProperties: false` 规则。 | [sync_upstream_skills.py](file:///F:/Video_as_Code_skills_sync/skills/motion-video-director/scripts/sync_upstream_skills.py) |
| **3. Windows Chrome/Edge 启动进程退出 0 导致 `measure.mjs shot` 提前失败** | `withPage()` 在 `win32` 下同时监听 `stderr` 与轮询 `${profile}/DevToolsActivePort` 获取 `ws://127.0.0.1:<port><path>`；启动进程退出 `0`（Windows Launcher 转交后台浏览器进程）时不再误判失败；退出前通过 `Browser.close` 优雅关闭真实浏览器。Chrome（`31044 B`）与 Edge（`31043 B`）均实测生成合法 PNG（`89 50 4E 47`），`No console errors.`。 | [measure.mjs](file:///F:/Video_as_Code_skills_sync/skills/extract-taste/measure.mjs) |

---

## 二、 本轮实测结果摘要（含全部 8 项对抗负控）

| 检查项 | 实测结果 | 退出码 |
| :--- | :--- | :---: |
| `audit_skills.py`（A1–A7） | `SKILLS_AUDIT_PASSED (6/6)` | `0` |
| `sync_upstream_skills.py verify` | `12 entries` 全部通过（含完整递归 Schema、`license_file`、`track_all_files`） | `0` |
| `sync_upstream_skills.py check` | 零错误；`motion2code` 及 5 项 `ibelick/skills` 均为 `UP_TO_DATE` | `0` |
| `measure.mjs shot`（Chrome + Edge） | Chrome `31044 B` / Edge `31043 B` 合法 PNG（`89 50 4E 47`），`No console errors.` | `0` |
| **负控 1**：镜像升级注入缺头 `SKILL.md` | `[ROLLBACK]` 还原原文件与原锁 | `1` |
| **负控 2**：当前格式未合并 `--accept-staged` | `[REFUSED]` 拒绝结案，锁与暂存保留 | `1` |
| **负控 3**：旧版两字段 `_staging_meta.json` `--accept-staged` | `[REFUSED]` 拒绝静默结案，锁与暂存保留 | `1` |
| **负控 4**：`run_audit` 抛出 `OSError` 启动异常 | `[ROLLBACK]` 锁文件逐字节恢复，暂存目录保留 | `1` |
| **负控 5**：`version=123`、`last_checked_at=123`、`upstream.branch=""` | `verify` 与 `audit_skills.py` 均拒绝 | `1` |
| **负控 6**：`digest_algorithm="md5"` + 非法 `normalization` + 多余字段 | `verify` 与 `audit_skills.py` 均拒绝 | `1` |
| **负控 7**：删除 `extract-taste` 中 `measure.mjs` 摘要 | `audit_skills.py` 捕获 `[A7]` 未追踪文件 | `1` |
| **负控 8**：篡改 `device-frames/SKILL.md` | `audit_skills.py` 捕获 `[A7] digest mismatch` | `1` |
