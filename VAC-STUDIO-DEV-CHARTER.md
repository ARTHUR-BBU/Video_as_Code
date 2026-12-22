# VAC Studio Fixed Dev / Audit / UAT Charter (`VAC-STUDIO-DEV-CHARTER.md`)

> **Authority**: Binding operational charter for all VAC Studio milestones (M5–M8 and beyond), enforced via [`AGENTS.md`](AGENTS.md) Rule #2.
> **Baseline**: `main@4ce0d776` (M0–M4 merged and verified).

---

## 1. Fixed 5-Role Swarm Team & Subagent Charter

Every milestone executes with a fixed 5-role topology. Role boundaries are strict: no role may bypass its file ownership or audit authority.

| Role | Roster Pattern | Workspace Mode | Model Policy | Ownership & Mandate | Prohibited Actions |
| :--- | :--- | :--- | :--- | :--- | :--- |
| **1. Coordinator** | `coordinator` | Main / Coord | Default | System architecture, WBS decomposition, conflict-free file-ownership matrix, wave gating, blocker resolution, and final user reporting. | **NEVER edits product source code inline.** Must delegate all code/test/doc changes to scoped workers. |
| **2. Feature Dev Workers** | `<feature>-dev` (1–3 parallel workers) | `share` | Default | Implements disjoint feature modules in Wave-1, writes unit/contract tests, and verifies local compilation (`npx tsc --noEmit`) before handoff. | **NEVER edits shared wiring files** (`App.tsx`, `server/index.ts`, `package.json`) or another worker's files. **NEVER weakens gate thresholds.** |
| **3. Integrator** | `integrator` | `share` | Default | Wave-2 single owner of shared wiring files (`vac_studio/src/App.tsx`, `vac_studio/server/index.ts`, `vac_studio/package.json`). Merges Wave-1 branches, wires routes/components, and runs full M0–M(N) regression suites. | Must not silently drop Wave-1 assertions or skip existing M0–M4 regression gates. |
| **4. Independent Auditor** | `m<N>-auditor` | `inherit` (read-only) + isolated `D:\VacTemp\audit\` worktree | **Mandatory: `gemini-4-carbon-medium` (Gemini Carbon Medium)** | Independent adversarial verification. Allocates an isolated worktree under `D:\VacTemp\audit\` via `vac_temp_cli.ts alloc --category audit --owner-pid <livePid>`, executes real Chrome CDP E2E tests, runs adversarial negative controls & zero-echo checks, archives evidence under `reports/audits/`, and issues a **binding `PASSED` or `REJECTED` verdict**. | **Strictly read-only on repo working tree.** Never trusts dev-claimed logs without independent re-execution. Never runs on the same model as the Dev author if avoidable; `gemini-4-carbon-medium` is mandatory. |
| **5. Release Shipper** | `release-shipper` | `share` / release worktree | Default | Executes `--no-ff` merge of audited milestone branch into `main`, runs 100% post-merge regression (`build` + M0–M(N) gates), pushes `origin/main`, verifies GitHub Actions Linux CI is `GREEN`, and confirms `gh issue list --state open` has 0 CI/regression issues. | **NEVER merges without a binding `PASSED` verdict from Independent Auditor.** Never force-pushes `main`. |

### Independent Auditor Protocol (`gemini-4-carbon-medium`)
1. **Model Pinning**: Spawned explicitly with `model: "gemini-4-carbon-medium"`. If quota/capacity blocks execution, halt and escalate to `Coordinator` — never silently downgrade to a dev worker self-audit.
2. **Isolated Worktree Allocation**:
   ```powershell
   $alloc = npx tsx vac_studio/scripts/vac_temp_cli.ts alloc --category audit --label m5 --owner-pid $PID | ConvertFrom-Json
   git worktree add --detach "$($alloc.dir)\wt" <target-commit-sha>
   ```
   Always clean up in `try / finally` via `vac_temp_cli.ts release --dir $alloc.dir --token $alloc.ownerToken` (or `complete` if retaining up to the 3-audit cap).
3. **Mandatory Audit Checks**:
   - **Real Chrome CDP E2E**: Launch real Chromium/Chrome via `ChromeCdpHarness` (closed with `await harness.closeAsync()`), verifying DOM rendering, console/pageerror cleanliness, WebSocket handshake, and interactive state transitions.
   - **Adversarial Negative Controls**: Inject deliberate fault cases (e.g., HB17/HB18/HB19 violations, dynamic AST expressions, port collision, invalid RPC payloads) and verify the system rejects/blocks them rather than returning false-positive PASS.
   - **Zero-Echo & Anti-Mock Verification**: Verify telemetry/AST/render outputs come from live execution (no hardcoded stub metrics, no mocked `fetch`/CDP responses in gate suites).
   - **Binding Verdict**: Archive report under `reports/audits/<milestone>_<shortSha>_independent_<YYYYMMDD>/AUDIT_VERDICT.md` with explicit `VERDICT: PASSED` or `VERDICT: REJECTED` plus reproducible command transcripts.

---

## 2. Fixed 6-Stage Dev → Audit → Acceptance Loop

```mermaid
flowchart LR
    S0["Stage 0<br>Prototype & PRD Gate"] --> S1["Stage 1<br>Wave-1 Parallel Dev"]
    S1 --> S2["Stage 2<br>Wave-2 Integration"]
    S2 --> S3["Stage 3<br>Independent Audit<br>(gemini-4-carbon-medium)"]
    S3 -- "REJECTED" --> S1
    S3 -- "PASSED" --> S4["Stage 4<br>Main Merge & Linux CI Gate"]
    S4 --> S5["Stage 5<br>User UAT Handoff<br>(提交给用户一起测试)"]
    S5 -- "User Sign-off" --> Next["Next Milestone"]
```

### Stage 0: Prototype & PRD Gate
- **Owner**: `Coordinator` + Doc/Prototype Authors.
- **Deliverables**: Updated PRD specification + interactive HTML prototype (e.g., `vac_studio/prototype/index.html`) demonstrating layout, tokens, and interaction flows.
- **Exit Gate**: **Explicit user sign-off** before any Wave-1 production code is written.

### Stage 1: Wave-1 Parallel Dev
- **Owner**: 1–3 `Feature Dev Workers` in isolated `share` workspaces.
- **Rules**: Disjoint file ownership declared upfront in the WBS. Each worker implements its vertical slice + unit/contract tests and passes `npx tsc --noEmit`.
- **Exit Gate**: Clean commits on feature branches with zero edits to shared wiring files (`App.tsx`, `server/index.ts`, `package.json`).

### Stage 2: Wave-2 Integration
- **Owner**: `Integrator` (single owner of shared wiring files).
- **Rules**: Merge Wave-1 branches, wire UI/server/scripts, run `npm run build` and **all existing regression gates** (`test:m0`, `test:m1`, `test:m1:2`, `test:m1:3`, `test:m2`, `test:m3`, `test:m4`, plus new `test:m<N>`).
- **Exit Gate**: Clean build + 100% green local gate suite + commit SHA ready for audit.

### Stage 3: Independent Audit (`gemini-4-carbon-medium`)
- **Owner**: `Independent Auditor` (`gemini-4-carbon-medium`).
- **Rules**: Audit the exact Stage-2 commit SHA inside an isolated `D:\VacTemp\audit\` worktree. Execute real Chrome CDP E2E, adversarial negative controls, and zero-echo verification.
- **Exit Gate**:
  - `PASSED` → Proceed to Stage 4.
  - `REJECTED` → Mandatory loop back to Stage 1/2 with itemized blocking defects; re-audit required on the new commit SHA.

### Stage 4: Main Merge & Linux CI Gate
- **Owner**: `Release Shipper`.
- **Rules**:
  1. `git merge --no-ff <audited-branch>` into `main`.
  2. Re-run 100% post-merge regression (`npm run build` + all `test:m*` gates).
  3. Push `origin/main` and wait for GitHub Actions Linux CI (`gh run list` / `gh run watch`) to finish `GREEN`.
  4. Check `gh issue list --state open` — zero open CI or regression blocker issues permitted.
- **Exit Gate**: `origin/main` updated, Linux CI `GREEN`, 0 open CI issues.

### Stage 5: User UAT Handoff ("提交给用户一起测试")
- **Owner**: `Coordinator`.
- **Rules**: Deliver a structured UAT handoff packet to the user containing:
  1. **One-command launch instructions** (e.g., `cd vac_studio; npm run studio`) with clickable `http://127.0.0.1:<port>` URL.
  2. **Milestone User UAT Test Checklist** (concrete visual, interactive, and edge-case checks from [`VAC_STUDIO_PRD_V3_DELIVERABLE.md`](VAC_STUDIO_PRD_V3_DELIVERABLE.md)).
  3. **Audit evidence link** (`reports/audits/.../AUDIT_VERDICT.md`).
- **Exit Gate**: User completes joint UAT and signs off before opening the next milestone.

---

## 3. Hard Red Lines

Violating any red line is an automatic Stage-3 `REJECTED` verdict:

1. **Zero Threshold Weakening**: Never relax HB1–HB19 gates, `TC-SYNC-01` timing bounds (`max |e(t)| < 8.0ms`, `RMS <= 3.5ms`, `max |ΔFrame| = 0`), Earshot `-14.0 LUFS` loudness tolerance, or AST CST preservation assertions to make a failing test pass. Fix the implementation, never the bar.
2. **Temporary Directory Governance (`VAC-TEMP-POLICY.md`)**:
   - All temp dirs, Chrome `--user-data-dir`, and audit worktrees MUST be allocated via `vac_studio/src/utils/vacTemp.ts` or `vac_studio/scripts/vac_temp_cli.ts` under `VAC_TEMP_ROOT` (default `D:\VacTemp`).
   - External CLI callers MUST pass a live `--owner-pid <liveCallerPid>` on `alloc` and `--token <ownerToken>` on `complete` / `release`.
   - Zero symlinks/junctions inside `VAC_TEMP_ROOT`; zero direct `os.tmpdir()` / `$env:TEMP` / `tempfile.mkdtemp()` for `vac-*` dirs; always call `await harness.closeAsync()` and release in `try/finally`.
3. **Windows PowerShell 5.1 Hygiene**:
   - All Windows commands and scripts must be PowerShell 5.1 compatible: never use `&&` or `||` chaining (use `;` with `$LASTEXITCODE` / `$?` checks), never assume POSIX flags (`rm -rf`, `head -n`, `grep`), and ensure cross-platform Node/TS scripts work on both Windows and Linux CI.
4. **Zero Untracked File Pollution**:
   - Never commit or leave behind temporary logs, ad-hoc test artifacts, `.vac/runtime.json`, `cookies.txt`, scratch videos, or untracked build dumps inside the repository. Permanent audit evidence belongs exclusively in `reports/audits/`.

---

## 4. Operational Clauses from Task Playbook (`VAC-TASK-PLAYBOOK.md`)

All roles and stages in this charter operate under [`VAC-TASK-PLAYBOOK.md`](VAC-TASK-PLAYBOOK.md) (packaged for cross-project reuse as [`skills/vac-project-autopilot/SKILL.md`](skills/vac-project-autopilot/SKILL.md)). Three operational clauses are binding on every dispatch:

1. **Independent Thinking — Evidence Over Bot Deference**:
   - Neither Dev Workers, Integrators, nor Auditors may blindly defer to unverified bot, reviewer, or subagent objections.
   - Every critique or review comment MUST be verified independently against source code, specification contracts, and reproducible command outputs. Confirmed defects are fixed at root cause; false positives are rebutted with concrete evidence.
2. **Explicit Test-Depth Tiering (`Light` / `Standard` / `Heavy`)**:
   - Every task card and worker brief MUST declare an explicit test-depth tier:
     - **`Light`**: Docs, copy, or isolated low-risk single-file tweaks → targeted typecheck/lint/unit check; no independent audit required.
     - **`Standard`**: Normal feature work, refactors, or bug fixes → `npm run build` + module unit/contract tests + adjacent regression gates; independent audit optional based on blast radius.
     - **`Heavy`**: Milestone merges into `main`, core engine/protocol/security/render-pipeline changes → 100% build + full M0–M(N) regression + real Chrome CDP E2E + adversarial negative controls + mandatory `gemini-4-carbon-medium` independent audit + Linux CI `GREEN`.
3. **Out-of-Scope Findings Logged Without Unsolicited Edits**:
   - Any unrelated defect, refactor opportunity, or code smell discovered while executing an assigned slice MUST NOT be edited opportunistically.
   - Log such items concisely in an `Out-of-Scope Findings` section at the end of the worker/auditor report so the Coordinator and user can triage them cleanly without contaminating the current diff.
