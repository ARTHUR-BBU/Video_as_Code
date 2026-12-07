# Codex 独立复审交接报告（v2 整改闭环）：上游 Skill 维护通道与 `ibelick/skills` 整合

- **交付分支**：`feat/skills-upstream-sync-and-ibelick`
- **基线分支**：`main` (`2d795cc`)
- **交付标签**：`skills-upstream-sync-delivery`
- **PR 对比链接**：https://github.com/ARTHUR-BBU/Video_as_Code/compare/main...feat/skills-upstream-sync-and-ibelick
- **隔离声明**：本交付全程在独立 worktree 完成，**未修改**暂停中的 M1.3 分支（`feat/m1-3-skeleton-and-linux-fix`）。

---

## 一、 针对首轮审计 4 项阻断的整改闭环

| 首轮阻断项 | 整改措施 | 关键文件 |
| :--- | :--- | :--- |
| **1. 升级失败留下已改写的文件与锁** | ① `mirror` 升级前对目标文件与 `upstreams.lock.json` 做字节级快照；`audit_skills.py` 失败或异常时原子回滚并退出 `1`。<br>② `adapted-fork` / `absorbed-rules` 暂存时记录 `pre_stage_local_digests` 与 `upstream_changed_files`；若上游有变更但本地目标文件未改动，**拒绝** `--accept-staged`（除非显式 `--no-local-changes-needed --reason "..."`），且审计失败时回滚锁并保留暂存目录。 | [sync_upstream_skills.py](file:///F:/Video_as_Code_skills_sync/skills/motion-video-director/scripts/sync_upstream_skills.py) |
| **2. A7 未执行 Schema、文件覆盖与 `upstream_digests` 比对** | ① `verify_lockfile` 严格执行 `skills-upstreams.v1.json`（含 `additionalProperties: false`、`digest_algorithm` / `normalization` / `origin_type` / `integration_mode` 枚举、`track_all_files` 布尔必选、`license_file` 存在性）。<br>② `track_all_files: true` 时递归扫描 `skills/<local_skill>/`，任何未登记文件直接报 `[A7]` 退出 `1`。<br>③ 为 `cinetic` / `motion2code` / `taste-skill` / `earshot` / `extract-taste` 补齐 `upstream_digests`，`check` 按 `upstream_digests` 比对上游，`motion2code@0f003288` 准确报 `UP_TO_DATE`。 | [skills-upstreams.v1.json](file:///F:/Video_as_Code_skills_sync/skills/schemas/skills-upstreams.v1.json)<br>[upstreams.lock.json](file:///F:/Video_as_Code_skills_sync/skills/upstreams.lock.json) |
| **3. `extract-taste/measure.mjs` 本机 Windows Chrome/Edge 失败** | 在 `withPage()` 中针对 `win32` 改用 `--remote-debugging-port=0` + `stderr` 解析 `ws://` + Node 原生 `WebSocket`（保留非 Windows 的 `--remote-debugging-pipe`），将 `extract-taste` 标记为 `adapted-fork` 并记录 `local_patches` 与双端摘要。Windows Chrome（`28985 B`）与 Edge（`28983 B`）实测均生成合法 PNG（`89 50 4E 47`），`No console errors.`。 | [measure.mjs](file:///F:/Video_as_Code_skills_sync/skills/extract-taste/measure.mjs) |
| **4. 缺少 `ibelick/skills` 完整 MIT 声明** | 原样引入上游 `aa3806d9` 的 `LICENSE` 至 `skills/LICENSES/ibelick-skills.MIT.LICENSE`，并在 `upstreams.lock.json` 全部 5 条 `ibelick/skills` 记录与 `DEPENDENCIES.md` 中绑定 `license_file` 且纳入 A7 校验。 | [ibelick-skills.MIT.LICENSE](file:///F:/Video_as_Code_skills_sync/skills/LICENSES/ibelick-skills.MIT.LICENSE)<br>[DEPENDENCIES.md](file:///F:/Video_as_Code_skills_sync/DEPENDENCIES.md) |

---

## 二、 Codex 独立复审命令

```bash
# 1. 全量治理门禁（A1/A2/A3/A4/A6/A7，预期退出 0，SKILLS_AUDIT_PASSED (6/6)）
python skills/motion-video-director/scripts/audit_skills.py

# 2. 离线锁文件 Schema / 许可证 / 文件覆盖 / 摘要核验（预期退出 0，12 entries）
python skills/motion-video-director/scripts/sync_upstream_skills.py verify

# 3. 实时上游检查（预期退出 0；motion2code 与 5 个 ibelick 条目均为 UP_TO_DATE）
python skills/motion-video-director/scripts/sync_upstream_skills.py check

# 4. Windows 真浏览器截图实测（预期退出 0，生成合法 PNG 且无 console error）
node skills/extract-taste/measure.mjs --help
# 生成测试页并截图：
node skills/extract-taste/measure.mjs shot <local_html_path> <out_png_path>
```

---

## 三、 本轮实测结果摘要（含 5 项对抗负控）

| 检查项 | 实测结果 | 退出码 |
| :--- | :--- | :---: |
| `audit_skills.py`（A1–A7） | `SKILLS_AUDIT_PASSED (6/6)` | `0` |
| `sync_upstream_skills.py verify` | `12 entries` 全部通过（含 Schema、`license_file`、`track_all_files`） | `0` |
| `sync_upstream_skills.py check` | 零错误；`motion2code` 及 5 项 `ibelick/skills` 均为 `UP_TO_DATE` | `0` |
| `measure.mjs shot`（Chrome + Edge） | Chrome `28985 B` / Edge `28983 B` 合法 PNG（`89 50 4E 47`），无报错 | `0` |
| **负控 1**：镜像升级注入缺头 `SKILL.md` | 审计失败后自动 `[ROLLBACK]`，原 `SKILL.md` 与 `upstreams.lock.json` 字节不变 | `1` |
| **负控 2**：`cinetic` 未合并直接 `--accept-staged` | `[REFUSED]` 拒绝结案，锁文件未推进，`.upgrade-staging/cinetic` 保留 | `1` |
| **负控 3**：锁文件改为 `md5` + 非法规范化 + 多余字段 | `verify` 与 `audit_skills.py` 均拒绝 | `1` |
| **负控 4**：删除 `extract-taste` 中 `measure.mjs` 摘要 | `audit_skills.py` 捕获 `[A7]` 未追踪文件并拒绝 | `1` |
| **负控 5**：篡改 `device-frames/SKILL.md` | `audit_skills.py` 捕获 `[A7] digest mismatch` 并拒绝 | `1` |
