# Repository Agent Rules (`AGENTS.md`)

All coding and auditing agents (including Antigravity and Codex CLI) working in this repository MUST follow these rules:

1. **Temporary Directory Governance (`VAC-TEMP-POLICY.md`)**:
   - Read and obey [VAC-TEMP-POLICY.md](VAC-TEMP-POLICY.md) before creating any temporary directory, Chrome `--user-data-dir`, or audit worktree.
   - All VAC toolchain and external audit temporary directories MUST be allocated via [`vac_studio/src/utils/vacTemp.ts`](vac_studio/src/utils/vacTemp.ts) or [`vac_studio/scripts/vac_temp_cli.ts`](vac_studio/scripts/vac_temp_cli.ts), rooted at `VAC_TEMP_ROOT` (default `D:\VacTemp` on Windows).
   - External callers using the CLI MUST explicitly pass a live `--owner-pid <liveCallerPid>` on `alloc` (omitting it or passing a dead PID fails fast) and pass `--token <ownerToken>` on `complete` / `release`.
   - Never use symlinks or Windows junctions inside `VAC_TEMP_ROOT`; `vacTemp` enforces full `realpath` boundary checks on every path segment.
   - Direct calls to `os.tmpdir()`, `tempfile.mkdtemp()`, or `$env:TEMP` for `vac-cdp-*`, `vac-m13-*`, `vac-flag-*`, `vac-ab-*`, or `vac-dxva-*` are prohibited.
   - Always release Chrome harnesses via `await harness.closeAsync()` and release temp dirs in `try/finally`, never delete unmanaged directories or directories with an active PID / `< 30 min` mtime, and archive permanent audit evidence under `reports/audits/`.
