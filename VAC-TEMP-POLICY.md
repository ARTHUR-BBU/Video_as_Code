# VAC-Studio 临时文件治理规范（VAC-TEMP-POLICY）

## 1. 临时目录根路径与布局
- **默认根路径（Windows）**：`D:\VacTemp`
- **环境变量覆盖**：`VAC_TEMP_ROOT`（未设置时默认 `D:\VacTemp`；非 Windows 平台默认 `<os.tmpdir()>/VacTemp`）。
- **回退策略**：启动时自动创建根目录并做可写性探测；仅当首选根目录不可用或不可写时，打印 `[VAC-TEMP] WARNING` 后回退到系统临时目录下的 `VacTemp` 子目录。
- **标准目录命名与归属元数据**：
  ```text
  <VAC_TEMP_ROOT>\<category>\<runId>\
  ```
  - `category`：按用途分类，推荐 `cdp`、`audit`、`flag`、`ab`、`dxva`、`general`。
  - `runId`：`<ISO时间戳>-p<ownerPid>-<6位随机hex>[-<label>]`（显式指定重复 `runId` 时必须报 `VAC_TEMP_DUPLICATE_RUN_ID` 拒绝，绝不复用或破坏已有目录）。
  - 每个由 VAC 分配的目录内写入两份元数据：
    1. `.vac-meta.json`（`managedBy: "vac-temp"`、`ownerToken`、`runId`、`category`、`createdAt`）：**归属校验依据**。任何无此元数据的目录（如用户自有目录 `personal/pictures`）一律视为未托管目录，`sweep` 与 `release` 绝对跳过/拒绝。
    2. `.vac-in-use.json`（`pid`、`ownerToken`、`startedAt`、`category`、`runId`）：**活跃租约标记**。外置调用方必须显式传入**当前存活**的长生命周期调用方 `--owner-pid <pid>`（省略或传入已退出/不存在 PID 均报错退出 1）。

## 2. 公共入口（所有脚本与 Agent 共用）
- **TypeScript / Node.js 模块**：[`vacTemp.ts`](vac_studio/src/utils/vacTemp.ts)
  - `resolveVacTempRoot()`
  - `createVacTempDir(category, options?)` -> `{ dir, root, category, runId, ownerPid, ownerToken, cleanup(), markCompleted() }`
  - `sweepVacTemp(options?)`
  - `markVacTempDirCompleted(dirPath, options?)`
  - `releaseVacTempDir(dirPath, options?)`
- **跨工具 CLI 入口**（供 Codex CLI、PowerShell、Python 外置审计脚本调用）：[`vac_temp_cli.ts`](vac_studio/scripts/vac_temp_cli.ts)
  - `npx tsx vac_studio/scripts/vac_temp_cli.ts alloc --category audit --label m13 --owner-pid <liveCallerPid>`（必须显式传入 `--owner-pid`，否则报错退出 1；输出含 `dir` 与 `ownerToken` 的 JSON）
  - `npx tsx vac_studio/scripts/vac_temp_cli.ts complete --dir <dir> --token <ownerToken>`（审计保留但不删除时摘除 `.vac-in-use.json`）
  - `npx tsx vac_studio/scripts/vac_temp_cli.ts release --dir <dir> --token <ownerToken>`（先自动注销目录内嵌套的 Git worktree，再彻底删除目录）
  - `npx tsx vac_studio/scripts/vac_temp_cli.ts sweep`
  - `npx tsx vac_studio/scripts/vac_temp_cli.ts root`

## 3. 自动清理与安全边界
- **不建常驻后台服务或系统计划任务**：全部清扫挂在“每次运行开始时（`createVacTempDir`）”与“运行结束时（`try/finally`）”。
- **用完即删与跨进程防误删**：
  - 正常结束或捕获异常退出时，必须在 `try/finally` 中调用 `cleanup()`（或 CLI `release --dir <dir> --token <ownerToken>`）。
  - 若目标目录仍持有存活 PID 的 `.vac-in-use.json`，且调用方未提供匹配的 `ownerToken`，`release` / `complete` 必须报错退出并保留目录，绝不允许跨运行误删。
- **Git worktree 完整回收**：`release` 与 `sweep` 在删除目录前会自动检测并执行 `git worktree remove --force`；若 Git 注销失败（例如 worktree 被锁定），必须立即中止删除并返回非零错误，保留目录与活动标记。
- **浏览器关闭**：`ChromeCdpHarness` 必须调用 `await harness.closeAsync()`（发送 CDP `Browser.close` 并等待进程与调试端口退出后再清理 `D:\VacTemp\cdp\` 配置目录），避免浏览器锁文件残留。
- **活动与 30 分钟保护 / 24h TTL / 3 份审计 / 5 GB 上限**：
  - 存活 PID 或修改时间 `< 30 分钟` 的目录一律跳过；
  - 非保护且 `> 24 小时` 的已托管目录自动回收；
  - `audit` 类最多保留最近 3 份已完成目录（长期保留的审计结论与日志应归档至 `reports/audits/`）；
  - 总量超 5 GB 时按最旧优先清理非保护目录，全受保护仍超限则打印 `[VAC-TEMP-QUOTA-WARNING]`。

## 4. 禁止事项
- 禁止直接调用 `os.tmpdir()`、`tempfile.mkdtemp`、`$env:TEMP` 拼接 `vac-*` 临时目录。
- 禁止修改用户级或系统级 `TEMP` / `TMP` 环境变量，禁止修改注册表，禁止创建计划任务，禁止对 Temp 使用 junction / 符号链接；所有分配、清扫与释放操作都会逐段校验 `realpath` 与重解析点，若类别目录或子目录为符号链接/Windows 联接或解析到配置根之外，立即拒绝并中止操作。
- 禁止触碰 `C:\Windows`、`C:\ProgramData`、`C:\Users\<user>\.codex`、`C:\Users\<user>\.gemini` 及任何未托管目录。
