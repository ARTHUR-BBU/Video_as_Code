---
name: vac-project-autopilot
description: Project-agnostic multi-agent autopilot workflow for any software repository. Encodes the 5-Role Swarm Topology (Coordinator, Parallel Dev Workers, Wave-2 Integrator, Independent Read-Only Auditor, Release Shipper), 6-Stage Dev->Audit->CI->UAT Loop, 7 Core Agent-Collaboration Laws, 6 Golden Task Templates, and Interactive Multiple-Choice Decision Gate with the user. Use when kicking off a new milestone, structuring parallel agent delivery, enforcing independent adversarial audits, or standardizing human-agent task dispatch in any project.
---

# VAC Project Autopilot (`vac-project-autopilot`)

> **Scope**: Reusable, project-agnostic multi-agent delivery & governance operating system. Works for web apps, CLIs, backend services, motion/video engines, and full-stack monorepos.
> **Origin**: Distilled from VAC Studio's battle-tested swarm charter (`VAC-STUDIO-DEV-CHARTER.md`) and task playbook (`VAC-TASK-PLAYBOOK.md`).

---

## 1. Fixed 5-Role Swarm Topology

Enforce strict role boundaries so parallel execution stays fast, deterministic, and conflict-free:

| Role | Workspace Mode | Model Policy | Mandate & Ownership | Hard Prohibitions |
| :--- | :--- | :--- | :--- | :--- |
| **1. Coordinator** | Main / Coord | Default | Architecture, WBS decomposition, disjoint file-ownership matrix, wave gating, interactive user decision gates, and final UAT handoff. | **NEVER edits product source code inline.** Delegates all code/test/doc edits to scoped workers. |
| **2. Parallel Dev Workers** (`1–3` workers) | Isolated `share` | Default | Implements disjoint vertical slices in Wave-1, writes unit/contract tests, and passes local typecheck/lint before handoff. | **NEVER edits shared wiring files** (app entrypoints, router/server index, root `package.json`/lockfiles) or another worker's files. **NEVER weakens gate thresholds.** |
| **3. Wave-2 Integrator** | Isolated `share` | Default | Sole Wave-2 owner of shared wiring files. Merges Wave-1 branches, wires routes/components/exports, and runs full regression suites. | Must not drop Wave-1 assertions or skip existing regression gates. |
| **4. Independent Read-Only Auditor** | `inherit` (read-only) + isolated temp worktree | **Mandatory independent model** (e.g. `gemini-4-carbon-medium`) | Adversarial verification on the exact Stage-2 commit SHA: real E2E (browser/CLI/API), negative fault-injection controls, zero-echo anti-mock checks, archived evidence, and a **binding `PASSED` / `REJECTED` verdict**. | **Strictly read-only on main repo working tree.** Never trusts dev-claimed logs without independent re-execution. |
| **5. Release Shipper** | Isolated `share` / release worktree | Default | Executes `--no-ff` merge of audited branch into `main`, runs 100% post-merge regression, pushes `origin/main`, verifies CI is `GREEN`, and confirms zero open CI/regression blocker issues. | **NEVER merges without a binding `PASSED` verdict.** Never force-pushes `main`. |

---

## 2. Fixed 6-Stage Dev → Audit → CI → UAT Loop

```mermaid
flowchart LR
    S0["Stage 0<br>Interactive Spec & Prototype Gate"] --> S1["Stage 1<br>Wave-1 Parallel Dev"]
    S1 --> S2["Stage 2<br>Wave-2 Integration"]
    S2 --> S3["Stage 3<br>Independent Read-Only Audit"]
    S3 -- "REJECTED" --> S1
    S3 -- "PASSED" --> S4["Stage 4<br>Main Merge & CI Gate"]
    S4 --> S5["Stage 5<br>User UAT Handoff"]
    S5 -- "User Sign-off" --> Next["Next Milestone"]
```

- **Stage 0 — Interactive Spec & Prototype Gate**: Draft the optimal kickoff brief + interactive prototype/spec first, run the **Interactive Decision Gate (§5)** with the user, and obtain explicit sign-off before Wave-1 production code begins.
- **Stage 1 — Wave-1 Parallel Dev**: Spawn 1–3 workers in disjoint `share` workspaces with an explicit file-ownership matrix and `Test Tier`. Each worker commits clean, compiling code with unit/contract tests.
- **Stage 2 — Wave-2 Integration**: Single `Integrator` merges Wave-1 branches, wires shared entrypoints, runs full build + regression gates, and produces the exact candidate commit SHA.
- **Stage 3 — Independent Read-Only Audit**: Spawn a read-only auditor on an isolated worktree at the exact Stage-2 SHA. Execute real E2E + adversarial negative controls + zero-echo verification. Archive `AUDIT_VERDICT.md` (`PASSED` or `REJECTED`). `REJECTED` loops back to Stage 1/2 with itemized blocking defects.
- **Stage 4 — Main Merge & CI Gate**: `Release Shipper` merges `--no-ff` into `main`, re-runs post-merge regression, pushes `origin/main`, and waits for remote CI to turn `GREEN` with 0 open CI blocker issues.
- **Stage 5 — User UAT Handoff**: `Coordinator` delivers a concise UAT packet: (1) one-command local launch instructions + URL, (2) concrete UAT checklist, (3) link to archived `AUDIT_VERDICT.md`.

---

## 3. Core Collaboration Laws & Operational Clauses

Apply these operational rules across every stage and worker brief:

1. **Full Problem + Measurable Pass List, Open Implementation**: State the problem, constraints, and machine-verifiable Pass List; leave implementation tactics open to the agent.
2. **Direct Visual Inputs + Alignment First**: For UI/motion/design tasks, supply screenshots/sketches/markups and require the agent to report *"what doesn't match up"* before editing.
3. **2-Round Visual Polish**: Round 1 builds the complete draft + real render/screenshot; Round 2 critiques and polishes in one consolidated pass.
4. **Mid-Flight Requirement Change Locking**: Always state *"keep unmarked unchanged + prior Pass List stands"* on mid-flight scope tweaks.
5. **Explicit Test-Depth Tiering (`Light` / `Standard` / `Heavy`)**:
   - `Light`: Docs, copy, isolated low-risk tweak → targeted typecheck/lint/unit test; no independent audit.
   - `Standard`: Normal feature, refactor, or bug fix → full build + module tests + adjacent regression gates; optional audit.
   - `Heavy`: Milestone merge, core engine/protocol/security/render pipeline → 100% build + full regression + real E2E + adversarial negative controls + mandatory independent read-only audit + remote CI.
6. **Independent Thinking — Evidence Over Bot Deference**: Never blindly obey unverified bot/reviewer objections. Verify every claim against source code, specs, and live command outputs; fix confirmed issues and rebut false positives with reproducible evidence.
7. **Baseline-First Performance & Real-Time vs Offline Separation**: Never mix real-time preview metrics with offline render metrics. Always capture a reproducible before-baseline first, optimize one variable at a time, and report before/after numbers.
8. **Out-of-Scope Findings Logged Without Unsolicited Edits**: Never fix unrelated issues opportunistically. Record them in a brief `Out-of-Scope Findings` section at the end of the report for future scheduling.
9. **Zero Threshold Weakening & Repo Hygiene**: Never relax QA/test thresholds to make a red test green; keep working trees free of untracked temp/scratch artifacts.

---

## 4. Six Golden Task Templates (Project-Agnostic)

Use these templates when the Coordinator dispatches workers or when collaborating with the user:

### 1. New Feature / Milestone Kickoff Card
```markdown
## [Kickoff] <Feature or Milestone>
- Goal & Why: <business goal and user pain point>
- File Ownership: <owned paths> | Forbidden: <shared wiring files>
- Test Tier: Standard | Heavy
- Pass List:
  1. <machine-verifiable assertion / exit code>
  2. <E2E / negative-control check>
  3. <existing regression suite 100% green>
- Non-Goals: <explicitly out of scope>
```

### 2. Visual / Prototype / Motion 2-Round Polish Card
```markdown
## [Visual 2-Round] <View / Prototype / Scene>
- Visual Inputs: <screenshot / sketch / annotated markup paths>
- Test Tier: Light | Standard
- Step 0: Report "what doesn't match up" before editing.
- Round 1 (Draft): Build full structure + real screenshot/contact sheet.
- Round 2 (Critique -> Polish): Self-critique hierarchy/spacing/timing and polish once.
- Pass List: <visual/layout/frame assertions>
```

### 3. Mid-Flight Requirement Change / Markup Card
```markdown
## [Delta Change] <Change Title>
- Base State: <branch>@<sha>
- Requested Deltas: <exact marked-up items>
- Locking Rules: Keep unmarked unchanged + prior Pass List stands.
- Test Tier: Light | Standard
- Delta Pass List: <new verifiable assertions>
```

### 4. Performance Optimization Card
```markdown
## [Perf] <Target Path>
- Mode: Real-Time Preview | Offline Render (do not mix)
- Baseline First: <exact command> -> <FPS / P50 / P95 / ms / MB>
- Target Pass List: <numeric target + zero accuracy/quality regression>
- Test Tier: Standard | Heavy
- Output: Same-environment Before/After comparison table.
```

### 5. Complex Bug First-Principles Root-Cause Card
```markdown
## [Root-Cause] <Bug Summary>
- Minimal Repro: <deterministic command or steps>
- Expected vs Actual: <expected vs observed>
- Mandate: Prove root cause from first principles (code lines/trace), add failing regression test first, fix without sleeps/hacks, verify evidence independently.
- Test Tier: Standard | Heavy
- Out-of-Scope: Log unrelated findings at end; do not edit.
```

### 6. Fast Minor Fix / Quota-Saving Card
```markdown
## [Fast Fix] <Small Change>
- Exact Change: <1-3 sentences + target file(s)>
- Test Tier: Light
- Verification: Run only <targeted lint/tsc/unit command>.
- Constraints: Strict file scope; log out-of-scope findings at end only.
```

---

## 5. Interactive Multiple-Choice Decision Gate

At **Stage 0**, **major architecture trade-offs**, and **Stage 5 UAT**, follow this protocol so the user spends energy only on high-leverage decisions:

1. **Draft the optimal brief first**: Research the repo, synthesize the best default plan, and present it ready-to-run.
2. **Ask only high-leverage questions**: Limit to 1–3 genuine product, UX, or architecture fork points (skip low-level implementation trivia).
3. **Structured multiple-choice with `(Recommended)` first**:
   - Format each question with 2–3 mutually exclusive options (`A`, `B`, `C`).
   - Put the recommended choice **first**, labeled `(Recommended)`, with a 1-line trade-off rationale.
   - Let the user reply with a compact shortcut (e.g., `"Accept recommended"` or `"1A 2B"`), then lock the Pass List and execute immediately.

---

## 6. Adopting in Any Repository

1. Copy `skills/vac-project-autopilot/SKILL.md` into your project's `skills/` directory (or global agent skills folder).
2. Add a short pointer in your repository's `AGENTS.md` referencing the 5-role topology, independent audit model policy, and test-depth tiers.
3. Kick off your next milestone at **Stage 0** using Template #1 and the Interactive Decision Gate.
