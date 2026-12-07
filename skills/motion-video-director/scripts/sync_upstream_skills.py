#!/usr/bin/env python3
"""
Upstream Skill Provenance, Digest Verification, and Upgrade Channel.

Manages all skills registered in `skills/upstreams.lock.json` against
`skills/schemas/skills-upstreams.v1.json`:
  - verify  : Offline-safe integrity & provenance verification (also called by audit_skills.py A7).
  - check   : Query GitHub upstream commits & raw file digests against pinned lockfile state.
  - diff    : Show unified diff between upstream latest files and local files.
  - upgrade : Dry-run by default; `--apply` updates `mirror` skills in place or stages
              `adapted-fork`/`absorbed-rules` under `skills/.upgrade-staging/<id>/`;
              `--accept-staged` finalizes lockfile after manual merge & runs audit_skills.py.
"""

from __future__ import annotations

import argparse
import difflib
import hashlib
import json
import os
import re
import shutil
import subprocess
import sys
import urllib.error
import urllib.request
from datetime import datetime, timezone
from pathlib import Path
from typing import Any

USER_AGENT = "video-as-code-skill-sync"
HEX40_RE = re.compile(r"^[0-9a-f]{40}$")
DIGEST_RE = re.compile(r"^sha256:[0-9a-f]{64}$")


def repo_root() -> Path:
    return Path(__file__).resolve().parents[3]


def lockfile_path(root: Path) -> Path:
    return root / "skills" / "upstreams.lock.json"


def sha256_lf_bytes(raw: bytes) -> str:
    """Compute SHA-256 after normalizing CRLF -> LF so Windows and Linux match."""
    normalized = raw.replace(b"\r\n", b"\n")
    return f"sha256:{hashlib.sha256(normalized).hexdigest()}"


def utc_now_iso() -> str:
    return datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")


def load_lock(root: Path) -> dict[str, Any]:
    return json.loads(lockfile_path(root).read_text(encoding="utf-8"))


def save_lock(root: Path, data: dict[str, Any]) -> None:
    lockfile_path(root).write_text(
        json.dumps(data, indent=2, ensure_ascii=False) + "\n",
        encoding="utf-8",
    )


def github_headers(accept: str) -> dict[str, str]:
    headers = {"User-Agent": USER_AGENT, "Accept": accept}
    token = os.environ.get("GITHUB_TOKEN") or os.environ.get("GH_TOKEN")
    if token:
        headers["Authorization"] = f"Bearer {token}"
    return headers


def http_get_bytes(url: str, accept: str = "application/octet-stream", timeout: int = 15) -> bytes:
    req = urllib.request.Request(url, headers=github_headers(accept))
    with urllib.request.urlopen(req, timeout=timeout) as resp:
        return resp.read()


def fetch_latest_commit(repo: str, branch: str, cache: dict[tuple[str, str], dict[str, str]] | None = None) -> dict[str, str]:
    key = (repo, branch)
    if cache is not None and key in cache:
        return cache[key]

    result: dict[str, str] | None = None
    url = f"https://api.github.com/repos/{repo}/commits/{branch}"
    try:
        data = json.loads(http_get_bytes(url, accept="application/vnd.github+json").decode("utf-8"))
        msg = (data.get("commit", {}).get("message") or "").splitlines()[0]
        date = data.get("commit", {}).get("committer", {}).get("date") or ""
        result = {"sha": data["sha"], "date": date, "message": msg}
    except urllib.error.HTTPError as exc:
        if exc.code not in (403, 429):
            raise
    except urllib.error.URLError:
        pass

    if result is None:
        # Rate-limit-free fallback via git ls-remote
        proc = subprocess.run(
            ["git", "ls-remote", f"https://github.com/{repo}.git", f"refs/heads/{branch}"],
            capture_output=True,
            text=True,
            timeout=15,
            check=True,
        )
        line = (proc.stdout or "").strip().splitlines()
        if not line:
            raise RuntimeError(f"git ls-remote returned no ref for {repo}@{branch}")
        sha = line[0].split()[0]
        result = {"sha": sha, "date": "", "message": "(resolved via git ls-remote)"}

    if cache is not None:
        cache[key] = result
    return result


def build_raw_url(repo: str, ref: str, upstream_path: str, rel_file: str) -> str:
    clean_base = upstream_path.strip("/")
    clean_rel = rel_file.lstrip("/")
    full_path = clean_rel if clean_base in ("", ".") else f"{clean_base}/{clean_rel}"
    return f"https://raw.githubusercontent.com/{repo}/{ref}/{full_path}"


def tracked_upstream_files(entry: dict[str, Any]) -> list[str]:
    if entry.get("upstream_digests"):
        return sorted(entry["upstream_digests"].keys())
    return sorted(entry.get("file_digests", {}).keys())


def verify_lockfile(root: Path) -> list[str]:
    """Offline-safe A7 provenance and digest verification."""
    errors: list[str] = []
    lp = lockfile_path(root)
    if not lp.exists():
        return [f"[A7] Missing upstream lockfile: {lp}"]

    try:
        lock = json.loads(lp.read_text(encoding="utf-8"))
    except Exception as exc:
        return [f"[A7] Invalid JSON in {lp}: {exc}"]

    schema_rel = lock.get("$schema", "")
    if not schema_rel or schema_rel.startswith("http"):
        errors.append(f"[A7] upstreams.lock.json $schema must be a local relative path, got {schema_rel!r}")
    else:
        schema_file = (lp.parent / schema_rel).resolve()
        if not schema_file.exists():
            errors.append(f"[A7] upstreams.lock.json $schema missing on disk: {schema_file}")

    entries = lock.get("entries", [])
    if not isinstance(entries, list) or not entries:
        return errors + ["[A7] upstreams.lock.json must contain a non-empty 'entries' array"]

    seen_ids: set[str] = set()
    registered_local_skills: set[str] = set()

    for entry in entries:
        eid = entry.get("id", "<unknown>")
        if eid in seen_ids:
            errors.append(f"[A7] Duplicate entry id {eid!r} in upstreams.lock.json")
        seen_ids.add(eid)

        local_skill = entry.get("local_skill", "")
        origin = entry.get("origin_type", "")
        mode = entry.get("integration_mode", "")
        upstream = entry.get("upstream")
        pinned = entry.get("pinned_commit")

        if origin not in ("third-party", "in-repo", "external-spec"):
            errors.append(f"[A7] {eid}: invalid origin_type {origin!r}")
        if mode not in ("mirror", "adapted-fork", "absorbed-rules", "native"):
            errors.append(f"[A7] {eid}: invalid integration_mode {mode!r}")

        if mode != "absorbed-rules":
            registered_local_skills.add(local_skill)

        if origin == "third-party":
            if not isinstance(upstream, dict) or not all(upstream.get(k) for k in ("repo", "branch", "path", "license")):
                errors.append(f"[A7] {eid}: third-party entry must define upstream.repo/branch/path/license")
            if not isinstance(pinned, str) or not HEX40_RE.match(pinned):
                errors.append(f"[A7] {eid}: third-party entry must have 40-char hex pinned_commit, got {pinned!r}")

        if mode == "absorbed-rules":
            targets = entry.get("absorbed_into") or []
            if not targets:
                errors.append(f"[A7] {eid}: absorbed-rules entry must list absorbed_into targets")
            for rel_target in targets:
                if not (root / rel_target).exists():
                    errors.append(f"[A7] {eid}: absorbed_into target missing on disk: {rel_target}")
            up_digests = entry.get("upstream_digests") or {}
            if not up_digests:
                errors.append(f"[A7] {eid}: absorbed-rules entry must record upstream_digests")
            for rel_f, dg in up_digests.items():
                if not DIGEST_RE.match(dg):
                    errors.append(f"[A7] {eid}: invalid upstream_digests format for {rel_f}: {dg!r}")
        else:
            digests = entry.get("file_digests") or {}
            if not digests:
                errors.append(f"[A7] {eid}: file_digests cannot be empty for mode {mode!r}")
            for rel_f, expected in digests.items():
                if not DIGEST_RE.match(expected):
                    errors.append(f"[A7] {eid}: invalid digest format for {rel_f}: {expected!r}")
                    continue
                disk_file = root / "skills" / local_skill / rel_f
                if not disk_file.exists():
                    errors.append(f"[A7] {eid}: tracked file missing on disk: {disk_file.relative_to(root)}")
                    continue
                actual = sha256_lf_bytes(disk_file.read_bytes())
                if actual != expected:
                    errors.append(
                        f"[A7] {eid}: digest mismatch for skills/{local_skill}/{rel_f} "
                        f"(lock={expected[:18]}... vs disk={actual[:18]}...)"
                    )

    disk_skills = {p.parent.name for p in (root / "skills").glob("*/SKILL.md")}
    unregistered = sorted(disk_skills - registered_local_skills)
    if unregistered:
        errors.append(f"[A7] Disk skills missing from upstreams.lock.json: {unregistered}")

    return errors


def run_audit(root: Path) -> int:
    audit_script = root / "skills" / "motion-video-director" / "scripts" / "audit_skills.py"
    res = subprocess.run([sys.executable, str(audit_script)], cwd=str(root))
    return res.returncode


def select_entries(lock: dict[str, Any], skill_id: str | None) -> list[dict[str, Any]]:
    entries = lock.get("entries", [])
    if not skill_id:
        return entries
    matched = [e for e in entries if e["id"] == skill_id or e["local_skill"] == skill_id]
    if not matched:
        raise SystemExit(f"Unknown skill id: {skill_id}")
    return matched


def cmd_verify(args: argparse.Namespace) -> int:
    root = repo_root()
    errors = verify_lockfile(root)
    if errors:
        print("[VERIFY FAILED]")
        for e in errors:
            print(f"  - {e}")
        return 1
    print(f"[VERIFY PASSED] skills/upstreams.lock.json verified ({len(load_lock(root)['entries'])} entries).")
    return 0


def cmd_check(args: argparse.Namespace) -> int:
    root = repo_root()
    lock = load_lock(root)
    entries = [e for e in select_entries(lock, args.skill) if e.get("upstream")]
    results = []
    has_updates = False
    has_errors = False
    commit_cache: dict[tuple[str, str], dict[str, str]] = {}

    for entry in entries:
        eid = entry["id"]
        up = entry["upstream"]
        pinned = entry["pinned_commit"]
        mode = entry["integration_mode"]
        local_skill = entry["local_skill"]

        try:
            latest = fetch_latest_commit(up["repo"], up["branch"], cache=commit_cache)
            latest_sha = latest["sha"]
            tracked = tracked_upstream_files(entry)
            changed_files: list[str] = []
            local_drift: list[str] = []

            for rel_f in tracked:
                raw_url = build_raw_url(up["repo"], latest_sha, up["path"], rel_f)
                up_bytes = http_get_bytes(raw_url)
                up_digest = sha256_lf_bytes(up_bytes)
                baseline = (entry.get("upstream_digests") or entry.get("file_digests") or {}).get(rel_f)
                if up_digest != baseline:
                    changed_files.append(rel_f)

                if mode != "absorbed-rules":
                    disk_p = root / "skills" / local_skill / rel_f
                    expected_disk = entry.get("file_digests", {}).get(rel_f)
                    if not disk_p.exists() or sha256_lf_bytes(disk_p.read_bytes()) != expected_disk:
                        local_drift.append(rel_f)

            if local_drift:
                status = "LOCAL_DRIFT"
            elif latest_sha != pinned or changed_files:
                status = "UPDATE_AVAILABLE"
                has_updates = True
            else:
                status = "UP_TO_DATE"

            results.append(
                {
                    "id": eid,
                    "repo": up["repo"],
                    "mode": mode,
                    "pinned": pinned[:8],
                    "latest": latest_sha[:8],
                    "status": status,
                    "changed_files": changed_files,
                    "local_drift": local_drift,
                    "latest_msg": latest["message"],
                }
            )
        except Exception as exc:
            has_errors = True
            results.append(
                {
                    "id": eid,
                    "repo": up["repo"],
                    "mode": mode,
                    "pinned": (pinned or "")[:8],
                    "latest": "ERROR",
                    "status": "UPSTREAM_ERROR",
                    "error": str(exc),
                }
            )

    if args.json:
        print(json.dumps({"checked_at": utc_now_iso(), "results": results}, indent=2))
    else:
        print(f"{'ID':<28} {'MODE':<15} {'PINNED':<10} {'LATEST':<10} {'STATUS'}")
        print("-" * 86)
        for r in results:
            extra = ""
            if r.get("changed_files"):
                extra = f" files={','.join(r['changed_files'])}"
            elif r.get("error"):
                extra = f" ({r['error']})"
            print(f"{r['id']:<28} {r['mode']:<15} {r['pinned']:<10} {r['latest']:<10} {r['status']}{extra}")

    if has_errors:
        return 1
    if args.fail_on_updates and has_updates:
        return 2
    return 0


def cmd_diff(args: argparse.Namespace) -> int:
    root = repo_root()
    lock = load_lock(root)
    entry = select_entries(lock, args.skill)[0]
    up = entry.get("upstream")
    if not up:
        print(f"{entry['id']} has no upstream source (origin_type={entry['origin_type']}).")
        return 0

    latest = fetch_latest_commit(up["repo"], up["branch"])
    latest_sha = latest["sha"]
    print(f"# Upstream diff for {entry['id']} ({up['repo']}@{up['branch']} -> {latest_sha[:8]})")
    if entry.get("local_patches"):
        print(f"# Protected local_patches: {entry['local_patches']}")

    any_diff = False
    for rel_f in tracked_upstream_files(entry):
        raw_url = build_raw_url(up["repo"], latest_sha, up["path"], rel_f)
        up_text = http_get_bytes(raw_url).decode("utf-8", errors="replace").replace("\r\n", "\n")
        if entry["integration_mode"] == "absorbed-rules":
            up_digest = sha256_lf_bytes(up_text.encode("utf-8"))
            base_digest = (entry.get("upstream_digests") or {}).get(rel_f)
            print(f"## {rel_f}: upstream={up_digest[:18]}... vs lock={str(base_digest)[:18]}... "
                  f"({'CHANGED' if up_digest != base_digest else 'UNCHANGED'})")
            if up_digest != base_digest:
                any_diff = True
        else:
            disk_p = root / "skills" / entry["local_skill"] / rel_f
            local_text = disk_p.read_text(encoding="utf-8", errors="replace").replace("\r\n", "\n") if disk_p.exists() else ""
            diff_lines = list(
                difflib.unified_diff(
                    local_text.splitlines(keepends=True),
                    up_text.splitlines(keepends=True),
                    fromfile=f"local/skills/{entry['local_skill']}/{rel_f}",
                    tofile=f"upstream/{up['repo']}@{latest_sha[:8]}/{rel_f}",
                )
            )
            if diff_lines:
                any_diff = True
                sys.stdout.writelines(diff_lines)
    if not any_diff:
        print("No differences found.")
    return 0


def cmd_upgrade(args: argparse.Namespace) -> int:
    root = repo_root()
    lock = load_lock(root)
    entry = select_entries(lock, args.skill)[0]
    eid = entry["id"]
    up = entry.get("upstream")
    if not up:
        print(f"{eid} has no upstream source; nothing to upgrade.")
        return 0

    staging_dir = root / "skills" / ".upgrade-staging" / eid
    mode = entry["integration_mode"]

    if args.accept_staged:
        meta_path = staging_dir / "_staging_meta.json"
        if not meta_path.exists():
            raise SystemExit(f"Missing staging metadata at {meta_path}")
        meta = json.loads(meta_path.read_text(encoding="utf-8"))
        now = utc_now_iso()
        entry["pinned_commit"] = meta["latest_sha"]
        entry["last_checked_at"] = now
        entry["last_upgraded_at"] = now
        if mode == "absorbed-rules":
            entry["upstream_digests"] = meta["upstream_digests"]
        else:
            new_digests: dict[str, str] = {}
            for rel_f in entry["file_digests"]:
                disk_p = root / "skills" / entry["local_skill"] / rel_f
                new_digests[rel_f] = sha256_lf_bytes(disk_p.read_bytes())
            entry["file_digests"] = new_digests
            if "upstream_digests" in entry:
                entry["upstream_digests"] = meta["upstream_digests"]
        save_lock(root, lock)
        shutil.rmtree(staging_dir, ignore_errors=True)
        print(f"[ACCEPT-STAGED] Updated lockfile for {eid} -> {meta['latest_sha'][:8]}")
        return run_audit(root)

    latest = fetch_latest_commit(up["repo"], up["branch"])
    latest_sha = latest["sha"]
    tracked = tracked_upstream_files(entry)
    fetched: dict[str, bytes] = {}
    up_digests: dict[str, str] = {}

    for rel_f in tracked:
        raw_bytes = http_get_bytes(build_raw_url(up["repo"], latest_sha, up["path"], rel_f))
        fetched[rel_f] = raw_bytes
        up_digests[rel_f] = sha256_lf_bytes(raw_bytes)

    if not args.apply:
        print(f"[DRY-RUN] {eid} ({mode}): pinned={entry['pinned_commit'][:8]} -> latest={latest_sha[:8]}")
        for rel_f, dg in up_digests.items():
            base = (entry.get("upstream_digests") or entry.get("file_digests") or {}).get(rel_f)
            state = "CHANGED" if dg != base else "SAME"
            print(f"  - {rel_f}: {state} ({dg[:18]}...)")
        print("Re-run with --apply to apply (mirror) or stage (adapted-fork / absorbed-rules).")
        return 0

    now = utc_now_iso()
    if mode == "mirror":
        for rel_f, raw_bytes in fetched.items():
            dest = root / "skills" / entry["local_skill"] / rel_f
            dest.parent.mkdir(parents=True, exist_ok=True)
            dest.write_bytes(raw_bytes)
        entry["pinned_commit"] = latest_sha
        entry["file_digests"] = up_digests
        entry["last_checked_at"] = now
        entry["last_upgraded_at"] = now
        save_lock(root, lock)
        print(f"[UPGRADED] {eid} (mirror) -> {latest_sha[:8]}")
        return run_audit(root)

    # adapted-fork / absorbed-rules: stage safely without overwriting local patches
    staging_dir.mkdir(parents=True, exist_ok=True)
    diff_report = [
        f"# Staged Upgrade for `{eid}` (`{mode}`)",
        f"- Upstream: `{up['repo']}@{up['branch']}` (`{latest_sha}`)",
        f"- Local patches to preserve: `{entry.get('local_patches', [])}`",
        "",
    ]
    for rel_f, raw_bytes in fetched.items():
        staged_file = staging_dir / rel_f
        staged_file.parent.mkdir(parents=True, exist_ok=True)
        staged_file.write_bytes(raw_bytes)
        diff_report.append(f"- Staged `{rel_f}` ({up_digests[rel_f]})")
    (staging_dir / "UPGRADE_DIFF.md").write_text("\n".join(diff_report) + "\n", encoding="utf-8")
    (staging_dir / "_staging_meta.json").write_text(
        json.dumps({"latest_sha": latest_sha, "upstream_digests": up_digests}, indent=2) + "\n",
        encoding="utf-8",
    )
    print(f"[STAGED] {eid} ({mode}) written to {staging_dir.relative_to(root)}")
    print(f"Review/merge changes, then run: python skills/motion-video-director/scripts/sync_upstream_skills.py upgrade {eid} --accept-staged")
    return 0


def build_parser() -> argparse.ArgumentParser:
    p = argparse.ArgumentParser(description="Upstream skill provenance & upgrade manager")
    sub = p.add_subparsers(dest="command", required=True)

    sp_verify = sub.add_parser("verify", help="Verify lockfile & local file digests (offline)")
    sp_verify.set_defaults(func=cmd_verify)

    sp_check = sub.add_parser("check", help="Check upstream commits and digests via GitHub")
    sp_check.add_argument("--skill", help="Optional single skill id")
    sp_check.add_argument("--json", action="store_true", help="Emit JSON output")
    sp_check.add_argument("--fail-on-updates", action="store_true", help="Exit 2 when updates exist")
    sp_check.set_defaults(func=cmd_check)

    sp_diff = sub.add_parser("diff", help="Diff local skill against latest upstream")
    sp_diff.add_argument("skill", help="Skill id or local_skill name")
    sp_diff.set_defaults(func=cmd_diff)

    sp_up = sub.add_parser("upgrade", help="Upgrade mirror skill or stage adapted-fork/absorbed-rules")
    sp_up.add_argument("skill", help="Skill id or local_skill name")
    sp_up.add_argument("--apply", action="store_true", help="Apply mirror or stage adapted/absorbed upgrade")
    sp_up.add_argument("--accept-staged", action="store_true", help="Finalize staged upgrade into lockfile")
    sp_up.set_defaults(func=cmd_upgrade)
    return p


def main() -> int:
    parser = build_parser()
    args = parser.parse_args()
    return args.func(args)


if __name__ == "__main__":
    sys.exit(main())
