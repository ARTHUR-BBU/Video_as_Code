# Repository Agent Rules (`AGENTS.md`)

All coding and auditing agents (including Antigravity and Codex CLI) working in this repository MUST follow these rules:

1. **Temporary Directory Governance (`VAC-TEMP-POLICY.md`)**:
   - Read and obey [VAC-TEMP-POLICY.md](VAC-TEMP-POLICY.md) before creating any temporary directory, Chrome `--user-data-dir`, or audit worktree.
   - All VAC toolchain and external audit temporary directories MUST be allocated via the shared module [`vac_studio/src/utils/vacTemp.ts`](vac_studio/src/utils/vacTemp.ts) or its CLI wrapper [`vac_studio/scripts/vac_temp_cli.ts`](vac_studio/scripts/vac_temp_cli.ts), rooted at `VAC_TEMP_ROOT` (default `D:\VacTemp` on Windows).
   - Direct calls to `os.tmpdir()`, `tempfile.mkdtemp()`, or `$env:TEMP` for `vac-cdp-*`, `vac-m13-*`, `vac-flag-*`, `vac-ab-*`, or `vac-dxva-*` are prohibited.
   - Always release temporary directories in `try/finally` (`cleanup()` / `vac_temp_cli.ts release`), never delete directories created/modified within 30 minutes or holding an active `.vac-in-use.json` PID, and archive permanent audit evidence under `reports/audits/`.
