# VAC-Studio 临时文件治理规范（VAC-TEMP-POLICY）

## 1. 临时目录根路径与布局
- **默认根路径（Windows）**：`D:\VacTemp`
- **环境变量覆盖**：`VAC_TEMP_ROOT`（未设置时默认 `D:\VacTemp`；非 Windows 平台默认 `<os.tmpdir()>/VacTemp`）。
- **回退策略**：启动时自动创建根目录并做可写性探测；仅当首选根目录不可用或不可写时，打印 `[VAC-TEMP] WARNING` 后回退到系统临时目录下的 `VacTemp` 子目录。
- **标准目录命名**：
  ```text
  <VAC_TEMP_ROOT>\<category>\<runId>\
  ```
  其中：
  - `category`：按用途分类，推荐 `cdp`、`audit`、`flag`、`ab`、`dxva`、`general`。
  - `runId`：`<ISO时间戳>-p<PID>-<6位随机hex>[-<label>]`（也可显式传入合法 `runId`）。
  - 每个活跃运行目录内写入 `.vac-in-use.json`（包含 `pid`、`startedAt`、`category`、`runId`、`label`）。

## 2. 公共入口（所有脚本与 Agent 共用）
- **TypeScript / Node.js 模块**：[`vacTemp.ts`](vac_studio/src/utils/vacTemp.ts)
  - `resolveVacTempRoot()`
  - `createVacTempDir(category, options?)` -> `{ dir, root, category, runId, cleanup(), markCompleted() }`
  - `sweepVacTemp(options?)`
  - `markVacTempDirCompleted(dirPath, root?)`
  - `releaseVacTempDir(dirPath, root?)`
- **跨工具 CLI 入口**（供 Codex CLI、PowerShell、Python 外置审计脚本调用）：[`vac_temp_cli.ts`](vac_studio/scripts/vac_temp_cli.ts)
  - `npx tsx vac_studio/scripts/vac_temp_cli.ts alloc --category audit --label m13`
  - `npx tsx vac_studio/scripts/vac_temp_cli.ts complete --dir <dir>`（审计保留但不删除时摘除 `.vac-in-use.json`）
  - `npx tsx vac_studio/scripts/vac_temp_cli.ts release --dir <dir>`（运行结束立即删除）
  - `npx tsx vac_studio/scripts/vac_temp_cli.ts sweep`
  - `npx tsx vac_studio/scripts/vac_temp_cli.ts root`

## 3. 自动清理策略与触发时机
- **不建常驻后台服务或系统计划任务**：全部清扫挂在“每次运行开始时（`createVacTempDir`）”与“运行结束时（`try/finally`）”。
- **用完即删**：正常结束或捕获异常退出时，必须在 `try/finally` 中调用 `cleanup()`（或 CLI `release`）立即删除本次创建的目录。
- **活动运行保护**：
  - 带有 `.vac-in-use.json` 且对应 `pid` 仍存活的目录，**任何清理均跳过**（哪怕已超过 24 小时）。
  - 创建或修改时间在 **30 分钟内** 的目录，启动清扫与历史清理一律跳过，防止误删并行 Agent（如 Codex CLI / Antigravity）正在使用的目录。
  - 进程被强杀导致 `.vac-in-use.json` 残留但 `pid` 已退出且超过 30 分钟的目录，视为可回收残留，由下一次启动清扫自动删除。
- **24 小时过期回收**：启动清扫删除修改时间超过 24 小时且未受保护的子目录；被占用无法删除的跳过。
- **审计目录保留上限（`audit` 类）**：最多保留 **最近 3 份已完成**（非活跃且无 `.vac-in-use.json`）的 `audit` 目录；超过 3 份时按最旧优先删除（且仍受 24h 与 5GB 约束）。需要长期保留的审计结论、关键日志与探针报告，应归档到仓库固定目录 `reports/audits/`，不得留在临时目录。
- **5 GB 总量上限**：启动清扫统计 `VAC_TEMP_ROOT` 总占用；超过 5 GB 时按最旧优先删除非受保护目录。若剩余目录全部受保护仍超限，打印 `[VAC-TEMP-QUOTA-WARNING]` 告警而不强杀或误删活跃目录。

## 4. 禁止事项
- 禁止在 `vac_studio` 或外置审计脚本中直接调用 `os.tmpdir()`、`tempfile.mkdtemp`、`$env:TEMP` 拼接 `vac-cdp-*`、`vac-m13-*`、`vac-flag-*`、`vac-ab-*`、`vac-dxva-*` 等临时目录。
- 禁止修改用户级或系统级 `TEMP` / `TMP` 环境变量，禁止修改注册表，禁止创建计划任务。
- 禁止对 `Temp` 或 `D:\VacTemp` 使用 junction / 符号链接；所有路径操作必须先校验目标路径严格位于已解析的 `VAC_TEMP_ROOT` 内且非符号链接。
- 禁止触碰 `C:\Windows`、`C:\ProgramData`、`C:\Users\<user>\.codex`、`C:\Users\<user>\.gemini` 及其他非 `vac-*` 临时文件。
