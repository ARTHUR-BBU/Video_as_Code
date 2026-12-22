# Video-as-Code Skills Router (`skills/ROUTER.md`)

> **Purpose**: Single deterministic routing table (12 repo slots, 1-to-1 with `skills/manifest.json` and `DEPENDENCIES.md`) eliminating multi-skill collisions.
> Always resolve **one leaf execution owner** first, then follow its `pipeline` chain (e.g., `cinetic` -> `earshot` -> `motion-video-director` QA gate).

## 1. Mutually Exclusive Repo Routing Matrix (12 Slots)

| # | User Intent | Unique Owner | Status in Repo | Pipeline / Next Stage |
|---|---|---|---|---|
| 1 | **Create a new video/film from scratch** (launch film, product demo, teaser, kinetic type) | `cinetic` | `ready-in-repo` | `earshot` (optional audio) -> `motion-video-director` (QA) |
| 2 | **Reverse-engineer reference MP4 into Remotion TSX** (`motion_blueprint.json`) | `motion-video-deconstruct` | `partial-in-repo` | `motion-video-director` (QA) |
| 3 | **Rebuild flat 2D motion/UI clip as inline SVG + GSAP loop or `site.html`** | `motion2code` | `ready-in-repo` | `motion-video-director` (QA) |
| 4 | **Generate procedural SFX, audio kit, or 23-metric audio critique** | `earshot` | `requires-local-venv` | Fallback: `motion-video-director` (`ebur128`) |
| 5 | **Source & mix real CC-licensed foley/music** (Freesound / Mixkit / Openverse) | `real-sound` | `spec-only-external-scripts` | Fallback: `earshot` or `ffmpeg` + `motion-video-director` |
| 6 | **Build or polish a website, landing page, or app UI** | `taste-skill` | `ready-in-repo` | Self-contained (`inspect.mjs` / `lint.mjs`) |
| 7 | **Post-render HB1–HB20 / Freeze / Motion-Curve / LUFS QA & Policy** | `motion-video-director` | `orchestrator-policy` | Applied after leaf skill; never primary generator |
| 8 | **Film a live website/app on a realistic device screen with camera moves & hard cuts** | `filming-software` | `ready-in-repo` | `photographing-software` -> `device-frames` -> `motion-video-director` |
| 9 | **Render 3D photographic stills of software with lens depth-of-field & room light** | `photographing-software` | `ready-in-repo` | `device-frames` |
| 10 | **Frame screenshots, videos, or mockups in clean 2D hardware geometry** | `device-frames` | `ready-in-repo` | Self-contained CSS/SVG |
| 11 | **Extract palette, typography, and elements from a reference into a live taste canvas** | `extract-taste` | `ready-in-repo` | `taste-skill` (downstream build) |
| 12 | **Orchestrate multi-agent project delivery, swarm milestones, task playbooks & UAT gates** | `vac-project-autopilot` | `ready-in-repo` | Self-contained (`VAC-TASK-PLAYBOOK.md` / `VAC-STUDIO-DEV-CHARTER.md`) |

## 2. Canonical Script Path Convention
All cross-skill script invocations **must** use **repo-root-relative paths**: `skills/<skill>/scripts/<script>`. Bare `scripts/...` paths are forbidden in cross-skill references.

## 3. Optional Host/Global Extensions (Outside Repo)
Host environments may additionally expose global skills (e.g., `web-sims`, `hyperframes`). They are **not** counted in the 12 repo slots above and are optional host-level extensions.

## 4. Upstream Skill Maintenance & Upgrade Protocol
All skills in `skills/` (including absorbed rule sets) are tracked in `skills/upstreams.lock.json` against `skills/schemas/skills-upstreams.v1.json`.
When the user triggers an upstream maintenance check or upgrade:
1. Check upstream updates: `python skills/motion-video-director/scripts/sync_upstream_skills.py check` (or `npm --prefix vac_studio run skills:check-updates`).
2. Inspect diffs: `python skills/motion-video-director/scripts/sync_upstream_skills.py diff <skill>`.
3. Upgrade safely: `python skills/motion-video-director/scripts/sync_upstream_skills.py upgrade <skill> --apply` (`mirror` updates in-place; `adapted-fork` / `absorbed-rules` stages into `skills/.upgrade-staging/<skill>/` to protect `local_patches`, finalized via `--accept-staged`).
4. Verify full governance gate (A1–A7): `python skills/motion-video-director/scripts/audit_skills.py`.
