# Video-as-Code Studio (VAC Studio) v1.0 Deliverable PRD (`VAC_STUDIO_PRD_V3_DELIVERABLE.md`)

> **Language / 语言**: **English** | [中文版 (Chinese Edition)](VAC_STUDIO_PRD_V3_DELIVERABLE_ZH.md)  
> **Version**: `v3.0.0-DELIVERABLE-SPEC`  
> **Baseline**: Builds directly on [`VAC_STUDIO_PRD_V2_AUDIT_READY.md`](VAC_STUDIO_PRD_V2_AUDIT_READY.md) with **M0–M4 merged and verified on `main@4ce0d776`**.  
> **Interactive Prototype Reference**: [`vac_studio/prototype/index.html`](vac_studio/prototype/index.html) (Stage-0 user sign-off gate prior to M5 implementation).  
> **Governance**: Executed under [`VAC-STUDIO-DEV-CHARTER.md`](VAC-STUDIO-DEV-CHARTER.md) (5-role swarm + `gemini-4-carbon-medium` independent audit + 6-stage Dev → Audit → UAT loop).

---

## 1. Executive Summary & M0–M4 Baseline

VAC Studio is a local-first, deterministic **Video-as-Code IDE & Motion Graphics Studio** combining frame-accurate dual-stream playback, bidirectional `Code ⇋ MotionIR ⇋ Timeline` AST synchronization, real-time Anti-Slop HB1–HB19 telemetry, Earshot 0.4 psychoacoustic sound design, and production-grade rendering.

### What Is Already Shipped (`main@4ce0d776`, M0–M4)
- **M0–M1 (`test:m0`, `test:m1`, `test:m1:2`, `test:m1:3`, `test:net`)**: Dynamic port probing (`9720..9740`), `.vac/runtime.json` lock, WebSocket JSON-RPC 2.0 daemon, Web Audio hardware master clock + PI PLL servo (`TC-SYNC-01`: `max |ΔFrame| = 0`, `max |e(t)| < 8.0ms`, `RMS <= 3.5ms`), Remotion/Vector hosts, and five-track timeline engine.
- **M2 (`test:m2`, `test:ir`)**: Bidirectional `MotionIR ⇋ ts-morph AST` CST-preserving emitter/parser (`MDZ` vs `OPAQUE_USER_CODE` read-only guard) and OpenMotion template armory integration.
- **M3 (`test:m3`, `test:m3:earshot`, `test:m3:hud`)**: Earshot 0.4 psychoacoustic offset (`-60ms..+42ms`) + Stop-Down Notch (`-14.0 LUFS` BS.1770-4) bridge and live Anti-Slop HB1–HB19 telemetry analyzer.
- **M4 (`test:m4`)**: Real-browser Studio E2E integration wiring live `AntiSlopHUD`, `EarshotBankPanel`, `VectorHost`/`SplitDiffView`, FS watcher, and Pre-Flight Render Gate (`HB17`/`HB18`/`HB19` blocking).

### What v1.0 Deliverable (M5–M8) Completes
M0–M4 proved the engine; **M5–M8 turns VAC Studio into a shippable, daily-driver creative tool** with an **Apple Pro Apps × Antigravity IDE** interface, real file-backed workspace + live code editor + AI Director copilot, real FFmpeg/Remotion/HyperFrames production export pipeline, and desktop packaging with full CI & UAT sign-off.

---

## 2. Design System: Apple Pro Apps × Antigravity IDE Layout

All M5–M8 UI surfaces MUST strictly adhere to the token and layout contract demonstrated in [`vac_studio/prototype/index.html`](vac_studio/prototype/index.html).

### 2.1 Color & Surface Tokens

| Token Name | Hex / Value | Semantic Usage |
| :--- | :--- | :--- |
| `--vac-bg-obsidian` | `#0D0E11` | Root viewport background, stage matte surround, deepest recessed wells |
| `--vac-bg-surface` | `#14161B` | Primary docked panels (Left Drawer, Right Inspector, Timeline Dock) |
| `--vac-bg-elevated` | `#1C1F26` | Interactive cards, pills, input fields, hover states, popover surfaces |
| `--vac-glass-bg` | `rgba(20, 22, 27, 0.78)` | Floating Top Command Pill, modal sheets, HUD overlays |
| `--vac-glass-blur` | `blur(20px)` | Mandatory `backdrop-filter` on frosted glass floating chrome |
| `--vac-hairline` | `rgba(255, 255, 255, 0.08)` | 1px structural dividers, panel seams, track lanes, card borders |
| `--vac-hairline-strong` | `rgba(255, 255, 255, 0.14)` | Focused input borders, active split-diff divider, playhead handle |
| `--vac-text-primary` | `#F5F5F7` | Primary labels, active file names, stage overlays |
| `--vac-text-secondary` | `#98989D` | Panel headers, secondary metadata, inactive tabs |
| `--vac-text-tertiary` | `#636366` | Track ruler ticks, placeholders, disabled controls |
| `--vac-blue` | `#0A84FF` | Primary CTA, active selection ring, playhead indicator, active Activity Rail icon |
| `--vac-green` | `#30D158` | Daemon `CONNECTED`, Pre-Flight `PASS`, CI/Gate verified, `-14.0 LUFS` in-spec |
| `--vac-amber` | `#FFD60A` | `OPAQUE_USER_CODE` lock badge, non-blocking warnings, psychoacoustic offset indicator |
| `--vac-red` | `#FF453A` | Blocking Hard Bans (`HB1–HB19`), Pre-Flight `BLOCKED`, render/AST error states |

### 2.2 Typography & Numeric Discipline
- **UI Display & Body**: `-apple-system, BlinkMacSystemFont, "SF Pro Display", "SF Pro Text", "Inter", "PingFang SC", "Microsoft YaHei", "Noto Sans SC", system-ui, sans-serif`.
- **Code, Timecodes & Telemetry**: `"SF Mono", ui-monospace, "JetBrains Mono", Menlo, Consolas, monospace` with mandatory `font-variant-numeric: tabular-nums` on all frame counters, SMPTE timecodes (`00:00:07:30`), LUFS meters, and pixel diff readouts (`D̄`) so values never jitter horizontally at 60Hz.
- **Type Scale**: Micro-labels `11px` uppercase (`letter-spacing: 0.06em`, `font-weight: 600`), standard UI `13px`, section headers `14px` semibold, stage timecode readout `15px` mono semibold.

### 2.3 Four-Zone Spatial Layout

```text
┌───────────────────────────────────────────────────────────────────────────────────┐
│  ZONE 1: Top Unified Command Pill (48px, frosted glass blur 20px, centered pill)  │
│  [Project] [Mode: Stage|Split Diff|Code] [Play/Frame] [EN|中文] [Gate] [Export]   │
├──┬──────────────────┬───────────────────────────────────────┬─────────────────────┤
│A │ ZONE 2:          │ ZONE 3A: Center 16:9 Stage Canvas     │ ZONE 4:             │
│c │ Left Collapsible │  • Remotion / VectorHost / Split Diff │ Right Collapsible   │
│t │ Drawer (260px)   │  • Safe-area & Turbo Heatmap overlay  │ Panel (340px)       │
│i │  - Explorer      │  • Zero-jitter 60Hz hardware clock    │  - Inspector        │
│v │  - Armory (287)  ├───────────────────────────────────────┤  - Anti-Slop HUD    │
│i │  - Earshot (252) │ ZONE 3B: Rigid 5-Track Timeline Dock  │  - AI Director      │
│t │                  │  • Scenes / Fragments / Carrier /     │  - Live Code Sync   │
│y │                  │    Audio Cues / Telemetry Violations  │                     │
└──┴──────────────────┴───────────────────────────────────────┴─────────────────────┘
```

- **Collapsible Ergonomics**: Left Drawer (`Cmd/Ctrl + B`) and Right Panel (`Cmd/Ctrl + Alt + B`) collapse smoothly with state persisted in `localStorage`, maximizing Center 16:9 Stage real estate on 1080p/1440p/4K displays without layout overflow.
- **No Slop Chrome**: Zero decorative gradients, zero drop-shadow soup, strict 1px `rgba(255,255,255,0.08)` hairlines, and 4px/8px/12px radius hierarchy (Apple Pro Apps precision × Antigravity IDE density).

---

## 3. Complete Functional Specification (4 Zones & End-to-End Journeys)

### 3.1 Zone 1 — Top Unified Command Pill
- **Project Switcher & Daemon Status**: Displays active workspace name, live WebSocket status badge (`#30D158` `CONNECTED :9720`), and quick-open project dialog.
- **Segmented Viewport Mode**: Instant switch between `Stage` (pure 16:9 composition), `Split Diff` (interactive curtain + Turbo pixel-diff heatmap `D(x,y)`), and `Vector Sandbox` (deterministic `window.anim.seek(t)` iframe).
- **Transport & Clock Cluster**: Play/Pause (`Space`), Step `-1f / +1f` (`← / →`), Loop toggle, FPS/BPM pill (`60 FPS · 120 BPM`), and tabular SMPTE + Frame readout (`F0450 · 00:00:07:30`).
- **Bilingual Switcher (`EN | 中文`)**: Instant `EN | 中文` toggle directly in the Top Command Pill with `localStorage` persistence, switching all interface copy in real time without page reload or playback interruption.
- **Pre-Flight Gate & Export CTA**: Live status pill (`GATE READY` in `#30D158` or `N BLOCKERS` in `#FF453A`) directly adjacent to the `#0A84FF` `Export` button. Clicking `Export` while any blocking Hard Ban (`HB17`/`HB18`/`HB19`) is active opens the Pre-Flight Gate Drawer instead of starting render.

### 3.2 Zone 2 — Left Activity Rail (44px) & Collapsible Drawer (260px)
- **Explorer Tab**: Real filesystem tree of the active VAC project (`src/acts/*.tsx`, `MOTION.md`, `public/audio/*`, `package.json`) synced via `server/watcher.ts` (`chokidar`/fs watch). Shows `@vac:managed` vs `OPAQUE_USER_CODE` badges per file.
- **Template Armory Tab**: Searchable, tag-filterable browser for the 287 OpenMotion templates (`openmotion_catalog_index.json`). Supports one-click `Dry-Run Validate` and `Assemble into Project` (injects scene into `src/acts/` + updates `MotionIR` + timeline track).
- **Earshot Sound Bank Tab**: Searchable browser for the 252 Earshot 0.4 physical SFX generators, instant Web Audio audition, drag/click insertion onto the Audio Cue track with psychoacoustic `offset_ms` (`-60ms..+42ms`) and Stop-Down Notch controls.

### 3.3 Zone 3 — Center 16:9 Stage, Split Diff & Rigid Timeline Dock
- **Center 16:9 Stage**:
  - Hosts `RemotionHost` (frame-controlled via `AudioMasterClock`) or `VectorHost` (`anim.seek(t)`).
  - `Split Diff` overlay supports draggable curtain wipe, opacity blend, and Turbo heatmap (`D(x,y) > 15`) with live `D̄` scalar readout.
  - Background-tab defense (`visibilitychange` auto-freeze) preserved verbatim from M1.
- **Rigid 5-Track Timeline Dock**:
  - Tracks: (1) `Scenes` (drag edges for MDZ duration mutation; `🔒` read-only lock on `OPAQUE_USER_CODE`), (2) `Fragments` (word-count badges), (3) `Carrier / Transitions` (`waterfall`, `rack_focus`, `zoom_through`), (4) `Audio Cues & Stop-Down Notch` (shows visual `-offset_ms` lead marker), (5) `Telemetry Violations` (clickable `#FF453A` frame pins that seek directly to the offending frame).
  - Smooth wheel zoom down to single-frame ticks + BPM snap toggle.

### 3.4 Zone 4 — Right Collapsible Inspector / HUD / AI Director / Live Code Sync
- **Inspector Tab**: Property editor for selected Scene, Fragment, or Audio Cue (duration, transition type, `offset_ms`, `bedDb`, design tokens) wired to `MotionIR` atomic AST patcher.
- **Anti-Slop HUD Tab**: Real-time 60Hz telemetry cards for `HB1–HB19` (occupancy ratio `≥ 70%`, accent area `≤ 8%`, `HB17` text spring overshoot, `HB18` 30-frame static hold detector, `HB19` sidechain pumping detector, momentary/integrated LUFS `-14.0 ± 0.5`).
- **Live Code Sync Tab**: Embedded syntax-highlighted code editor bound to the active scene `.tsx` / `MOTION.md` file. Highlights `@vac:managed` blocks, reflects timeline drags in `< 50ms` via atomic write + CST preservation, and updates timeline/stage immediately on `Cmd/Ctrl + S`.
- **AI Director Copilot Tab**: Context-aware assistant panel receiving current `MotionIR` snapshot, active frame, and active `HB1–HB19` violations. Generates structured, diff-previewable patches (timing adjustments, Earshot cue placement, HB violation fixes) that the user reviews and applies through the same atomic `MotionIR` AST pipeline (never bypassing CST protection).

### 3.5 Bilingual i18n Requirement (`EN / 中文`)
VAC Studio v1.0 MUST ship with first-class, zero-reload bilingual (`EN / 中文`) internationalization across the entire application:
- **Top-Bar Instant Toggle & Persistence**: A segmented `EN | 中文` control in Zone 1 (Top Unified Command Pill) switches the active locale immediately (`< 16ms` re-render, zero playback glitch) and persists the user's choice in `localStorage` across reloads and sessions.
- **Complete 4-Zone & Modal Coverage**: Every user-facing string MUST be localized across:
  - **Zone 1 (Top Unified Command Pill)**: project switcher labels, daemon status badges, viewport mode segments, transport tooltips, gate status pills, and Export CTA.
  - **Zone 2 (Left Activity Rail & Collapsible Drawer)**: rail tooltips, Explorer headers/badges, Template Armory search/filters/actions, and Earshot Sound Bank controls.
  - **Zone 3 (Center 16:9 Stage & Rigid 5-Track Timeline Dock)**: stage overlay indicators, Split Diff controls, track labels, snap/zoom tooltips, and empty/error states.
  - **Zone 4 (Right Collapsible Panel)**: Inspector property labels, **Anti-Slop HUD** alerts and rule explanations, **Live Code Sync** status banners/actions, and **AI Director Copilot** prompts, patch diff cards, and action buttons.
  - **Tooltips & Export Pre-Flight Modal**: All hover tooltips, blocking violation diagnostics, codec/resolution presets, render progress telemetry labels, and post-render summary actions.
- **Canonical Technical Identifiers Preserved**: Machine-checked rule IDs, error codes, tokens, and code identifiers (`HB1–HB19`, `HB12`, `HB17`, `HB18`, `HB19`, `EXIT_CODE_HB18_LIVING_HOLD_VIOLATION`, `--vac-*`, `@vac:managed`, `OPAQUE_USER_CODE`, SMPTE timecodes, `-14.0 LUFS`, and file paths) MUST remain canonical and untranslated in both `EN` and `中文` modes for audit and log traceability.
- **Zero Layout Overflow Guarantee**: Both `EN` and `中文` copy MUST fit cleanly within all fixed-width panels (44px Activity Rail, 260px Left Drawer, 340px Right Panel, 48px Top Command Pill, Timeline track headers, and Export Pre-Flight Modal) with zero text clipping, zero line-wrap breakage, and zero horizontal overflow at `1280×720`, `1920×1080`, and `4K`.

### 3.6 End-to-End User Journeys
1. **Import / Create**: User launches `npm run studio` → opens existing project or creates new project from Template Armory → daemon parses `src/acts/*.tsx` & `MOTION.md` into `MotionIR`.
2. **Edit via Timeline / Code / AI**: User drags Scene duration on Timeline (atomic AST patch in `< 50ms`), edits custom shader/JSX in Live Code Sync (`OPAQUE_USER_CODE` preserved byte-for-byte), or asks AI Director to fix an `HB18` static hold via previewed patch.
3. **Diff & Earshot Mastering**: User toggles `Split Diff` to verify pixel alignment (`D̄`) against reference video, adds Earshot cues with psychoacoustic lead (`-33ms`), and confirms `-14.0 LUFS` Stop-Down Notch mix.
4. **Pre-Flight Gate**: User clicks `Export` → Pre-Flight Gate evaluates `HB17`/`HB18`/`HB19` + loudness + AST integrity. Any blocker highlights exact frame/rule and blocks export until fixed.
5. **Production Export**: Pre-Flight `PASS` unlocks render job runner → executes real FFmpeg + Remotion/HyperFrames headless export (`MP4 H.264/H.265` or `ProRes 422 HQ`), streams frame progress + ETA to UI, and opens built-in output artifact playback + folder reveal.

---

## 4. Phased Delivery Roadmap, Acceptance Gates & User UAT Checklists (M5 → M8)

> **Prerequisite**: Stage-0 user sign-off on [`vac_studio/prototype/index.html`](vac_studio/prototype/index.html) and this PRD before starting M5 Wave-1.  
> **Audit Rule**: Every milestone below MUST pass Stage-3 Independent Audit by **`gemini-4-carbon-medium`** and Stage-4 Linux CI GREEN before Stage-5 User UAT.

---

### Milestone M5 — Apple × Antigravity Shell & Design System Migration
- **Objective**: Migrate `vac_studio/src/` to the approved Apple Pro Apps × Antigravity IDE 4-zone layout and exact design tokens (`#0D0E11`, `#14161B`, `#1C1F26`, `blur(20px)`, `rgba(255,255,255,0.08)`, Apple Blue/Green/Amber/Red, SF Pro/Mono tabular numerals) while keeping all M0–M4 gates 100% green.
- **Scope**:
  - CSS token system (`vac_studio/src/index.css` / `tailwind.config.js`), Top Unified Command Pill, Left Collapsible Activity Rail & Drawer (`Explorer`/`Armory`/`Earshot`), Center 16:9 Stage + Split Diff + Rigid 5-Track Timeline Dock, Right Collapsible Panel (`Inspector`/`HUD`/`Code`/`AI` tabs).
  - Bilingual i18n runtime (`EN | 中文` top-bar toggle with `localStorage` persistence) covering all 4 UI zones, tooltips, HUD alerts, AI Director, and Export Pre-Flight Modal, with CJK font fallback and zero layout overflow in either language.
  - Keyboard shortcuts (`Space`, `←/→`, `Cmd/Ctrl+B`, `Cmd/Ctrl+Alt+B`) and responsive layout across 1080p/1440p/4K.
- **Automated Acceptance Gates (`npm run test:m5` + M0–M4 regression)**:
  - All existing `test:m0` through `test:m4` pass 100% with zero threshold changes.
  - Real Chrome CDP computed-style verification of exact root/panel/hairline/accent tokens, zero horizontal overflow at `1280×720` and `1920×1080`, collapsible panel state persistence, and `0` console/page errors.
  - Bilingual i18n CDP gate: toggle `EN ↔ 中文` in Zone 1, verify `localStorage` persistence across reload, confirm complete localization across all 4 UI zones, tooltips, HUD alerts, AI Director, and Export Pre-Flight Modal, and assert zero layout overflow in both languages at `1280×720` and `1920×1080`.
- **M5 User UAT Test Checklist (Stage 5)**:
  - [ ] Launch `cd vac_studio; npm run studio` and open the printed `http://127.0.0.1:<port>` URL in Chrome.
  - [ ] Confirm dark obsidian `#0D0E11` / `#14161B` surfaces, frosted glass Top Command Pill, and crisp 1px hairlines match the approved `vac_studio/prototype/index.html`.
  - [ ] Toggle Left Drawer (`Ctrl+B`) and Right Panel (`Ctrl+Alt+B`); verify Center 16:9 Stage smoothly expands without clipping or horizontal scrollbars.
  - [ ] Click the top-bar `EN | 中文` toggle and verify all 4 UI zones, tooltips, HUD alerts, AI Director, and Export Pre-Flight Modal switch instantaneously with zero layout overflow; reload the page and confirm the selected language persists via `localStorage`.
  - [ ] Scrub Timeline and press `Space` to play; verify SMPTE timecode and HUD numbers stay rock-steady (tabular numerals, zero horizontal jitter).
  - [ ] Switch `Stage` ↔ `Split Diff` ↔ `Vector Sandbox` in the Top Command Pill and verify live rendering + Pre-Flight badge responsiveness.

---

### Milestone M6 — Real Project Workspace, Live Code Editor & AI Director Copilot Pane
- **Objective**: Connect the Explorer, Live Code Sync editor, and AI Director Copilot pane to real project files on disk with full bidirectional `Code ⇋ MotionIR ⇋ Timeline` synchronization.
- **Scope**:
  - **Workspace & Explorer API**: Open/switch local VAC projects, browse real file tree, live reload on external edits via `server/watcher.ts`.
  - **Live Code Sync Editor**: Real file read/write with syntax highlighting, `@vac:managed` gutter indicators, `Cmd/Ctrl+S` atomic save, conflict detection, and `< 50ms` Timeline-drag → Code-view live reflection without mutating `OPAQUE_USER_CODE`.
  - **AI Director Copilot Pane**: Structured prompt + context builder (`MotionIR` + current frame + active `HB1–HB19` violations), diff preview card, and one-click `Apply Patch` / `Revert` routed through the validated `MotionIR` AST emitter (with deterministic offline/mock-free local rule-fixer fallback when no external LLM key is configured).
- **Automated Acceptance Gates (`npm run test:m6` + M0–M5 regression)**:
  - Round-trip E2E CDP test: edit scene duration in Timeline → verify file diff on disk & Live Code Editor update in `< 50ms`; edit code in Live Code Editor + save → verify Timeline & Stage update; verify `OPAQUE_USER_CODE` comments/shaders remain byte-for-byte untouched.
  - Adversarial negative control: inject dynamic expression `durationInFrames={calc()}` in Live Code Editor → verify Timeline locks drag handle with `🔒` badge and rejects GUI overwrite.
  - AI Director patch test: trigger an `HB18` static-hold violation → generate structured fix patch → verify diff preview & post-apply violation clears to `0`.
- **M6 User UAT Test Checklist (Stage 5)**:
  - [ ] Open a real project in the Left Explorer and click through `src/acts/*.tsx` and `MOTION.md` to confirm live file contents load in the Right Live Code Sync tab.
  - [ ] Drag a managed Scene bar on the Timeline and watch the exact `durationInFrames` number update live in the Code Editor without altering surrounding comments or indentation.
  - [ ] Edit a constant in the Code Editor, press `Ctrl+S`, and confirm the Timeline bar and 16:9 Stage reflect the change immediately.
  - [ ] Change a duration to a dynamic function call in Code Editor, save, and verify the Timeline displays the `🔒` read-only lock and blocks drag overwrite.
  - [ ] Open the AI Director tab on a frame with an active HUD warning, preview the proposed patch diff, click `Apply`, and confirm the warning clears cleanly.

---

### Milestone M7 — Production Render & Export Pipeline
- **Objective**: Deliver real, end-to-end production video rendering (FFmpeg + Remotion/HyperFrames headless capture) governed by the Pre-Flight Gate, with live job telemetry and in-app artifact playback.
- **Scope**:
  - **Render Job Runner (`server/render_pipeline.ts`)**: Real job queue executing headless frame/video render + Earshot audio mux (`-14.0 LUFS` BS.1770-4 verified) into `MP4 (H.264/BT.709)` or `ProRes 422 HQ`.
  - **Strict Pre-Flight Enforcement**: Server-side + client-side enforcement of `HB17`/`HB18`/`HB19` and AST validity; export API returns HTTP `422` / JSON-RPC error if bypassed with active blocking violations.
  - **Export Modal & Progress Stream**: Resolution (`1080p`/`4K`), FPS (`30`/`60`), codec preset, output path (validated against workspace/temp rules), real-time WebSocket progress bar (frame `k/N`, FPS, ETA, cancel button).
  - **Output Artifact Playback**: Post-render summary card with file size, duration, measured LUFS, inline `<video>` verification player, and "Open Output Folder" action.
- **Automated Acceptance Gates (`npm run test:m7` + M0–M6 regression)**:
  - Real end-to-end render test producing a non-empty playable `.mp4` verified via `ffprobe` (exact width/height, CFR frame count, audio stream present, valid duration).
  - Adversarial negative control: attempt direct `render.start` RPC while `HB17`, `HB18`, or `HB19` violation is injected → verify daemon hard-blocks export and produces zero output artifact.
  - Job cancellation test: cancel in-flight render → verify child FFmpeg/Chromium processes terminate cleanly and `D:\VacTemp` scratch dirs are released (`vacTemp` policy compliant).
- **M7 User UAT Test Checklist (Stage 5)**:
  - [ ] Trigger a deliberate `HB17` or `HB18` violation and click `Export`; verify export is blocked with clear frame/rule diagnostics.
  - [ ] Fix the violation until the Top Command Pill shows `GATE READY` (`#30D158`), open the Export dialog, select `1080p 60fps H.264 MP4`, and click `Start Render`.
  - [ ] Watch live frame progress, render FPS, and ETA stream smoothly in the Export panel.
  - [ ] When complete, play back the rendered `.mp4` directly in the post-render preview card and verify audio/video sync and visual crispness.
  - [ ] Start a second render and click `Cancel` mid-flight; confirm immediate cancellation and zero orphan `ffmpeg`/browser processes.

---

### Milestone M8 — Desktop Packaging, Full E2E Polish, CI Expansion & v1.0 Release Candidate
- **Objective**: Package VAC Studio for frictionless local desktop launch, expand GitHub Actions Linux CI to cover M3–M7 suites, polish accessibility/performance, and deliver the v1.0 User UAT Release Candidate.
- **Scope**:
  - **Desktop Packaging & One-Click Launcher**: Production bundle (`npm run build` served directly by daemon on same-origin `127.0.0.1:<port>` with zero Vite dev server dependency) + packaged desktop launcher (Windows shortcut/wrapper or Tauri/Electron shell as approved) with clean shutdown hooks (`SIGTERM`/`SIGINT` releasing `vacTemp` + child processes).
  - **GitHub Actions Linux CI Expansion**: Update `.github/workflows/` so Linux CI runs `npm run build` + `test:m0`, `test:m1`, `test:m2`, `test:m3`, `test:m4`, `test:m5`, `test:m6`, `test:m7` (headless Chromium + FFmpeg preinstalled in CI runner).
  - **Performance & Resilience Polish**: Cold start `≤ 1.5s`, client RSS `≤ 512 MB`, daemon RSS `≤ 256 MB`, zero unhandled rejections, clean offline operation.
- **Automated Acceptance Gates (`npm run test:m8` + full M0–M8 regression + Linux CI GREEN)**:
  - Packaged production mode E2E test (`npm run studio -- --prod`) passes full journey (Open → Edit → Diff → Pre-Flight → Export) in real Chrome CDP with zero dev-server dependency.
  - GitHub Actions Linux CI workflow runs 100% GREEN on `origin/main` with `0` open CI issues (`gh issue list --state open`).
  - Complete `reports/audits/v1_0_rc_independent_*/AUDIT_VERDICT.md` signed `PASSED` by `gemini-4-carbon-medium`.
- **M8 User UAT Test Checklist (Stage 5 — v1.0 Release Sign-Off)**:
  - [ ] Launch VAC Studio in packaged production mode (one-click desktop launcher / `npm run studio -- --prod`) with internet disconnected (offline check).
  - [ ] Complete the full 5-step creative journey end-to-end: Create/Open project → Edit via Timeline + Live Code + AI Director → Inspect Split Diff & Earshot cue → Pass Pre-Flight Gate → Export & play back final `.mp4`.
  - [ ] Close the app cleanly and verify `D:\VacTemp` has no leaked active lock dirs or orphan Chrome/Node/FFmpeg processes.
  - [ ] Confirm GitHub Actions Linux CI badge is GREEN on `main` and sign off on **VAC Studio v1.0 Release**.
