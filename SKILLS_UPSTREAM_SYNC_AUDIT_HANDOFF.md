# Codex 独立审计交接报告：上游 Skill 维护通道与 `ibelick/skills` 整合

- **交付分支**：`feat/skills-upstream-sync-and-ibelick`
- **基线分支**：`main` (`2d795cc`)
- **交付标签**：`skills-upstream-sync-delivery`
- **PR 对比链接**：https://github.com/ARTHUR-BBU/Video_as_Code/compare/main...feat/skills-upstream-sync-and-ibelick
- **隔离声明**：本交付全程在独立 worktree 完成，**未修改**暂停中的 M1.3 分支（`feat/m1-3-skeleton-and-linux-fix`）。

---

## 一、 交付清单

### 1. 上游 Skill 定期维护与升级通道
- [skills-upstreams.v1.json](file:///F:/Video_as_Code_skills_sync/skills/schemas/skills-upstreams.v1.json)：上游溯源与摘要锁文件 JSON Schema（`additionalProperties: false`、`sha256`、`lf-utf8` 规范化）。
- [upstreams.lock.json](file:///F:/Video_as_Code_skills_sync/skills/upstreams.lock.json)：全量纳管 **12 条记录**（11 个本地 Skill + 1 条 `absorbed-rules` 吸收规则），覆盖 `cinetic`、`motion2code`、`taste-skill`、`earshot`、`motion-video-director`、`motion-video-deconstruct`、`real-sound` 以及本次新增的 5 个 `ibelick/skills` 条目（全部锁定不可变提交 `aa3806d9817883d1c9d7a0a31d14d22d2da06571`，MIT 协议）。
- [sync_upstream_skills.py](file:///F:/Video_as_Code_skills_sync/skills/motion-video-director/scripts/sync_upstream_skills.py)：纯 Python 标准库同步引擎，支持：
  - `verify`：离线核验 Schema、本地文件存在性及 LF 规范化 SHA-256 摘要；
  - `check [--skill <id>] [--json] [--fail-on-updates]`：对比上游最新提交与文件摘要（内置 `git ls-remote` 无速率限制回退 + 单次运行缓存）；
  - `diff <skill>`：输出本地与上游最新版的 unified diff 并提示受保护的 `local_patches`；
  - `upgrade <skill> [--apply] [--accept-staged]`：默认 dry-run；`--apply` 对 `mirror` 直接覆写升级并触发 `audit_skills.py`，对 `adapted-fork` / `absorbed-rules` 安全暂存至 `skills/.upgrade-staging/<id>/`（已加入 `.gitignore`）以防覆盖本地补丁。
- [audit_skills.py](file:///F:/Video_as_Code_skills_sync/skills/motion-video-director/scripts/audit_skills.py)：新增 **规则 A7**（强制校验 `upstreams.lock.json` 溯源与摘要完整性）及新增槽位的 A1 互斥 `disambiguation` 检查，门禁升级为 **6/6**（`A1/A2/A3/A4/A6/A7`）。
- [package.json](file:///F:/Video_as_Code_skills_sync/vac_studio/package.json)：新增 `skills:verify` 与 `skills:check-updates` 命令入口。

### 2. 第一批整合的 `ibelick/skills` 能力（Plan A，锁定 `aa3806d9817883d1c9d7a0a31d14d22d2da06571`）
- `skills/filming-software/SKILL.md`（`mirror`）：3D 设备屏幕实拍、运镜、硬切与逐帧渲染 MP4 规范。
- `skills/photographing-software/SKILL.md`（`mirror`）：Three.js 3D 景深与室内布光软件实拍静帧规范。
- `skills/device-frames/SKILL.md`（`mirror`）：跨设备硬件几何与 2D CSS/SVG 框规范。
- `skills/extract-taste/`（`mirror`，含 `SKILL.md`、`measure.mjs`、`canvas/canvas.js`、`canvas/index.html`）：从 URL/图片/视频提取色板、字体、hover 动效并生成可实时编辑的 `taste/<slug>/index.html`。
- `skills/motion-video-director/SKILL.md`（吸收 `fixing-motion-performance`，`absorbed-rules`）：在 §1.4 固化合成器优先、禁同帧读写交错、禁轮询/失控 rAF、CSS 变量与图层提升铁律，并在 §5 映射表补充新能力。
- 同步更新 [manifest.json](file:///F:/Video_as_Code_skills_sync/skills/manifest.json)（`v1.3.0`，11 槽位）、[ROUTER.md](file:///F:/Video_as_Code_skills_sync/skills/ROUTER.md)（11 槽位路由表 + §4 上游维护协议）与 [DEPENDENCIES.md](file:///F:/Video_as_Code_skills_sync/DEPENDENCIES.md)。

---

## 二、 Codex 独立复核命令

请在独立工作树检出 `skills-upstream-sync-delivery` 后依次执行：

```bash
# 1. 全量治理门禁（A1/A2/A3/A4/A6/A7，预期退出 0，输出 SKILLS_AUDIT_PASSED (6/6)）
python skills/motion-video-director/scripts/audit_skills.py

# 2. 离线锁文件与摘要核验（预期退出 0，12 entries）
python skills/motion-video-director/scripts/sync_upstream_skills.py verify

# 3. 实时上游检查（预期退出 0，零 UPSTREAM_ERROR；5 个 ibelick 条目均为 UP_TO_DATE @ aa3806d9）
python skills/motion-video-director/scripts/sync_upstream_skills.py check

# 4. 上游差异与 dry-run 升级检查（预期均退出 0，无差异、不改写文件）
python skills/motion-video-director/scripts/sync_upstream_skills.py diff device-frames
python skills/motion-video-director/scripts/sync_upstream_skills.py upgrade device-frames

# 5. 新增 JS 脚本语法检查（预期退出 0）
node --check skills/extract-taste/measure.mjs

# 6. 负向篡改对抗测试（预期篡改后 audit_skills.py 报 [A7] digest mismatch 并退出 1，还原后退出 0）
python -c "from pathlib import Path; p=Path('skills/device-frames/SKILL.md'); orig=p.read_bytes(); p.write_bytes(orig+b'\n<!-- tamper -->'); import subprocess,sys; r=subprocess.run([sys.executable,'skills/motion-video-director/scripts/audit_skills.py']); p.write_bytes(orig); print('TAMPER_EXIT=', r.returncode); sys.exit(0 if r.returncode==1 else 1)"
```

---

## 三、 本轮实测结果摘要

| 检查项 | 实测结果 | 退出码 |
| :--- | :--- | :---: |
| `audit_skills.py`（A1/A2/A3/A4/A6/A7） | `SKILLS_AUDIT_PASSED (6/6)`，11 槽位 1:1 对齐 | `0` |
| `sync_upstream_skills.py verify` | `skills/upstreams.lock.json verified (12 entries)` | `0` |
| `sync_upstream_skills.py check` | 零 `UPSTREAM_ERROR`；5 项 `ibelick/skills` 均为 `UP_TO_DATE` (`aa3806d9`)；历史 4 项准确识别上游演进/本地差异 | `0` |
| `sync_upstream_skills.py diff device-frames` | `No differences found.` | `0` |
| `sync_upstream_skills.py upgrade device-frames` | `[DRY-RUN]` 正常输出，未修改文件 | `0` |
| `node --check skills/extract-taste/measure.mjs` | 语法通过 | `0` |
| 负向篡改对抗测试（修改 `device-frames/SKILL.md`） | `[A7] device-frames: digest mismatch` | `1`（还原后 `0`） |
