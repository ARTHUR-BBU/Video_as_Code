#!/usr/bin/env python3
"""
Upstream Skill Provenance, Digest Verification, and Upgrade Channel.

Manages all skills registered in `skills/upstreams.lock.json` against
`skills/schemas/skills-upstreams.v1.json`:
  - verify  : Offline-safe schema, provenance, license, file-coverage & digest verification (A7).
  - check   : Query GitHub upstream commits & raw file digests against pinned lockfile state.
  - diff    : Show unified diff between upstream latest files and local files.
  - upgrade : Dry-run by default; `--apply` atomically updates `mirror` skills (rolling back
              all files and lockfile on audit failure) or stages `adapted-fork`/`absorbed-rules`
              under `skills/.upgrade-staging/<id>/`; `--accept-staged` requires verified local
              merge changes (or explicit `--no-local-changes-needed --reason ...`) and rolls back
              on audit failure.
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
REPO_RE = re.compile(r"^[^/]+/[^/]+$")
IGNORED_PARTS = {"__pycache__", ".git", ".DS_Store"}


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


def fetch_latest_commit(
    repo: str,
    branch: str,
    cache: dict[tuple[str, str], dict[str, str]] | None = None,
) -> dict[str, str]:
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


def list_skill_files(skill_dir: Path) -> set[str]:
    found: set[str] = set()
    for p in skill_dir.rglob("*"):
        if not p.is_file():
            continue
        if any(part in IGNORED_PARTS for part in p.parts) or p.suffix == ".pyc":
            continue
        found.add(p.relative_to(skill_dir).as_posix())
    return found


def validate_json_schema(value: Any, schema: dict[str, Any], path: str = "$") -> list[str]:
    """Pure-stdlib JSON Schema Draft 2020-12 validator for upstreams.lock.json."""
    errors: list[str] = []
    expected_type = schema.get("type")
    if expected_type is not None:
        allowed_types = expected_type if isinstance(expected_type, list) else [expected_type]
        type_ok = False
        for t in allowed_types:
            if t == "null" and value is None:
                type_ok = True
            elif t == "boolean" and isinstance(value, bool):
                type_ok = True
            elif t == "string" and isinstance(value, str):
                type_ok = True
            elif t == "integer" and isinstance(value, int) and not isinstance(value, bool):
                type_ok = True
            elif t == "number" and isinstance(value, (int, float)) and not isinstance(value, bool):
                type_ok = True
            elif t == "array" and isinstance(value, list):
                type_ok = True
            elif t == "object" and isinstance(value, dict):
                type_ok = True
        if not type_ok:
            errors.append(f"[A7] {path}: expected type {expected_type}, got {type(value).__name__}")
            return errors

    if "enum" in schema and value not in schema["enum"]:
        errors.append(f"[A7] {path}: value {value!r} not in enum {schema['enum']}")

    if isinstance(value, str):
        if "minLength" in schema and len(value) < schema["minLength"]:
            errors.append(f"[A7] {path}: string length {len(value)} < minLength {schema['minLength']}")
        if "pattern" in schema and not re.search(schema["pattern"], value):
            errors.append(f"[A7] {path}: string {value!r} does not match pattern {schema['pattern']!r}")

    if isinstance(value, list):
        if "minItems" in schema and len(value) < schema["minItems"]:
            errors.append(f"[A7] {path}: array length {len(value)} < minItems {schema['minItems']}")
        if "items" in schema:
            for idx, item in enumerate(value):
                errors.extend(validate_json_schema(item, schema["items"], f"{path}[{idx}]"))

    if isinstance(value, dict):
        props = schema.get("properties", {})
        for req_k in schema.get("required", []):
            if req_k not in value:
                errors.append(f"[A7] {path}: missing required property {req_k!r}")
        add_prop = schema.get("additionalProperties", True)
        for k, v in value.items():
            if k in props:
                errors.extend(validate_json_schema(v, props[k], f"{path}.{k}"))
            elif add_prop is False:
                errors.append(f"[A7] {path}: disallowed extra property {k!r}")
            elif isinstance(add_prop, dict):
                errors.extend(validate_json_schema(v, add_prop, f"{path}.{k}"))

    return errors


def verify_lockfile(root: Path) -> list[str]:
    """Offline-safe A7 schema, provenance, license, coverage & digest verification."""
    errors: list[str] = []
    lp = lockfile_path(root)
    if not lp.exists():
        return [f"[A7] Missing upstream lockfile: {lp}"]

    try:
        lock = json.loads(lp.read_text(encoding="utf-8"))
    except Exception as exc:
        return [f"[A7] Invalid JSON in {lp}: {exc}"]

    if not isinstance(lock, dict):
        return ["[A7] upstreams.lock.json root must be a JSON object"]

    schema_rel = lock.get("$schema", "")
    if not schema_rel or not isinstance(schema_rel, str) or schema_rel.startswith("http"):
        return [f"[A7] upstreams.lock.json $schema must be a local relative path, got {schema_rel!r}"]
    schema_file = (lp.parent / schema_rel).resolve()
    if not schema_file.exists():
        return [f"[A7] upstreams.lock.json $schema missing on disk: {schema_file}"]

    schema = json.loads(schema_file.read_text(encoding="utf-8"))
    errors.extend(validate_json_schema(lock, schema, "$"))

    entries = lock.get("entries")
    if not isinstance(entries, list) or not entries:
        return errors or ["[A7] upstreams.lock.json must contain a non-empty 'entries' array"]

    item_schema = schema["properties"]["entries"]["items"]
    entry_req = set(item_schema.get("required", []))
    entry_allowed = set(item_schema.get("properties", {}).keys())
    origin_enum = item_schema["properties"]["origin_type"]["enum"]
    mode_enum = item_schema["properties"]["integration_mode"]["enum"]
    up_schema = item_schema["properties"]["upstream"]
    up_req = set(up_schema.get("required", []))
    up_allowed = set(up_schema.get("properties", {}).keys())

    seen_ids: set[str] = set()
    registered_local_skills: set[str] = set()

    for idx, entry in enumerate(entries):
        if not isinstance(entry, dict):
            errors.append(f"[A7] entries[{idx}] must be an object")
            continue

        eid = entry.get("id", f"<entry[{idx}]>")
        if eid in seen_ids:
            errors.append(f"[A7] Duplicate entry id {eid!r} in upstreams.lock.json")
        seen_ids.add(eid)

        missing_keys = sorted(entry_req - set(entry.keys()))
        if missing_keys:
            errors.append(f"[A7] {eid}: missing required keys {missing_keys}")
        if item_schema.get("additionalProperties") is False:
            extra_keys = sorted(set(entry.keys()) - entry_allowed)
            if extra_keys:
                errors.append(f"[A7] {eid}: disallowed extra keys {extra_keys}")

        local_skill = entry.get("local_skill", "")
        origin = entry.get("origin_type", "")
        mode = entry.get("integration_mode", "")
        track_all = entry.get("track_all_files")
        upstream = entry.get("upstream")
        pinned = entry.get("pinned_commit")

        if origin not in origin_enum:
            errors.append(f"[A7] {eid}: invalid origin_type {origin!r}")
        if mode not in mode_enum:
            errors.append(f"[A7] {eid}: invalid integration_mode {mode!r}")
        if not isinstance(track_all, bool):
            errors.append(f"[A7] {eid}: track_all_files must be a boolean")

        if mode != "absorbed-rules" and isinstance(local_skill, str) and local_skill:
            registered_local_skills.add(local_skill)

        if upstream is not None:
            if not isinstance(upstream, dict):
                errors.append(f"[A7] {eid}: upstream must be an object or null")
            else:
                missing_up = sorted(up_req - set(upstream.keys()))
                if missing_up:
                    errors.append(f"[A7] {eid}: upstream missing required keys {missing_up}")
                if up_schema.get("additionalProperties") is False:
                    extra_up = sorted(set(upstream.keys()) - up_allowed)
                    if extra_up:
                        errors.append(f"[A7] {eid}: upstream has disallowed extra keys {extra_up}")
                if not REPO_RE.match(str(upstream.get("repo", ""))):
                    errors.append(f"[A7] {eid}: invalid upstream.repo {upstream.get('repo')!r}")

        if origin == "third-party":
            if not isinstance(upstream, dict):
                errors.append(f"[A7] {eid}: third-party entry must define upstream")
            if not isinstance(pinned, str) or not HEX40_RE.match(pinned):
                errors.append(f"[A7] {eid}: third-party entry must have 40-char hex pinned_commit, got {pinned!r}")
            if isinstance(upstream, dict) and upstream.get("repo") == "ibelick/skills" and not entry.get("license_file"):
                errors.append(f"[A7] {eid}: ibelick/skills entry must declare license_file")
        elif pinned is not None and (not isinstance(pinned, str) or not HEX40_RE.match(pinned)):
            errors.append(f"[A7] {eid}: pinned_commit must be null or 40-char hex, got {pinned!r}")

        lic_file = entry.get("license_file")
        if lic_file is not None:
            if not isinstance(lic_file, str) or not lic_file:
                errors.append(f"[A7] {eid}: license_file must be a non-empty string")
            else:
                lic_path = root / lic_file
                if not lic_path.exists() or lic_path.stat().st_size == 0:
                    errors.append(f"[A7] {eid}: license_file missing or empty on disk: {lic_file}")

        if not isinstance(entry.get("local_patches"), list) or not all(isinstance(x, str) for x in entry.get("local_patches", [])):
            errors.append(f"[A7] {eid}: local_patches must be a list of strings")

        if mode == "mirror":
            if track_all is not True:
                errors.append(f"[A7] {eid}: mirror entry must set track_all_files=true")
            if entry.get("local_patches"):
                errors.append(f"[A7] {eid}: mirror entry cannot have local_patches")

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
                if not isinstance(dg, str) or not DIGEST_RE.match(dg):
                    errors.append(f"[A7] {eid}: invalid upstream_digests format for {rel_f}: {dg!r}")
        else:
            digests = entry.get("file_digests") or {}
            if not isinstance(digests, dict) or not digests:
                errors.append(f"[A7] {eid}: file_digests cannot be empty for mode {mode!r}")
            else:
                for rel_f, expected in digests.items():
                    if not isinstance(expected, str) or not DIGEST_RE.match(expected):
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
                if mode == "adapted-fork" and origin == "third-party":
                    up_digests = entry.get("upstream_digests") or {}
                    missing_up_dg = sorted(set(digests.keys()) - set(up_digests.keys()))
                    if missing_up_dg:
                        errors.append(f"[A7] {eid}: adapted-fork missing upstream_digests for {missing_up_dg}")
                    for rel_f, dg in up_digests.items():
                        if not isinstance(dg, str) or not DIGEST_RE.match(dg):
                            errors.append(f"[A7] {eid}: invalid upstream_digests format for {rel_f}: {dg!r}")

            if track_all is True and local_skill:
                skill_dir = root / "skills" / local_skill
                if skill_dir.exists():
                    on_disk = list_skill_files(skill_dir)
                    untracked = sorted(on_disk - set(digests.keys()))
                    if untracked:
                        errors.append(
                            f"[A7] {eid}: track_all_files=true but files on disk are missing from file_digests: {untracked}"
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


def current_target_digests(root: Path, entry: dict[str, Any]) -> dict[str, str]:
    """Snapshot LF-normalized digests of local files affected by an upgrade."""
    out: dict[str, str] = {}
    if entry["integration_mode"] == "absorbed-rules":
        for rel in entry.get("absorbed_into", []):
            p = root / rel
            out[rel] = sha256_lf_bytes(p.read_bytes()) if p.exists() else "MISSING"
    else:
        for rel in entry.get("file_digests", {}):
            p = root / "skills" / entry["local_skill"] / rel
            out[f"skills/{entry['local_skill']}/{rel}"] = sha256_lf_bytes(p.read_bytes()) if p.exists() else "MISSING"
    return out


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

            # For adapted-fork / absorbed-rules, compare upstream against upstream_digests!
            baseline_map = (
                entry.get("file_digests", {})
                if mode == "mirror"
                else (entry.get("upstream_digests") or {})
            )

            for rel_f in tracked:
                raw_url = build_raw_url(up["repo"], latest_sha, up["path"], rel_f)
                up_bytes = http_get_bytes(raw_url)
                up_digest = sha256_lf_bytes(up_bytes)
                if up_digest != baseline_map.get(rel_f):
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
        try:
            meta = json.loads(meta_path.read_text(encoding="utf-8"))
        except Exception as exc:
            print(f"[REFUSED] Invalid staging metadata JSON at {meta_path}: {exc}")
            return 1

        if (
            not isinstance(meta, dict)
            or not isinstance(meta.get("latest_sha"), str)
            or not HEX40_RE.match(meta["latest_sha"])
            or not isinstance(meta.get("upstream_digests"), dict)
            or not meta["upstream_digests"]
            or not isinstance(meta.get("pre_stage_local_digests"), dict)
            or not meta["pre_stage_local_digests"]
            or not isinstance(meta.get("upstream_changed_files"), list)
            or not all(isinstance(x, str) for x in meta["upstream_changed_files"])
        ):
            print(
                f"[REFUSED] Incomplete or legacy staging metadata in {meta_path}; "
                "re-stage with `upgrade <skill> --apply` and merge before accepting."
            )
            return 1

        pre_local = meta["pre_stage_local_digests"]
        cur_local = current_target_digests(root, entry)
        changed_upstream = meta["upstream_changed_files"]

        if changed_upstream and cur_local == pre_local:
            if not (args.no_local_changes_needed and (args.reason or "").strip()):
                print(
                    f"[REFUSED] Staged upgrade for {eid} has upstream changes ({changed_upstream}), "
                    "but local target files are unchanged since staging.\n"
                    "Merge the staged changes first, or pass --no-local-changes-needed --reason \"<why>\"."
                )
                return 1

        orig_lock_bytes = lockfile_path(root).read_bytes()
        now = utc_now_iso()
        entry["pinned_commit"] = meta["latest_sha"]
        entry["last_checked_at"] = now
        entry["last_upgraded_at"] = now
        if mode == "absorbed-rules":
            entry["upstream_digests"] = meta["upstream_digests"]
            absorbed_targets = {t.replace("\\", "/") for t in (entry.get("absorbed_into") or [])}
            for other in lock.get("entries", []):
                if other.get("integration_mode") == "absorbed-rules":
                    continue
                other_skill = other.get("local_skill", "")
                other_digests = other.get("file_digests")
                if not isinstance(other_digests, dict):
                    continue
                updated_other = False
                for rel_f in list(other_digests.keys()):
                    repo_rel = f"skills/{other_skill}/{rel_f}".replace("\\", "/")
                    target_p = root / repo_rel
                    if repo_rel in absorbed_targets and target_p.exists():
                        other_digests[rel_f] = sha256_lf_bytes(target_p.read_bytes())
                        updated_other = True
                if updated_other:
                    other["last_upgraded_at"] = now
        else:
            new_digests: dict[str, str] = {}
            for rel_f in entry["file_digests"]:
                disk_p = root / "skills" / entry["local_skill"] / rel_f
                new_digests[rel_f] = sha256_lf_bytes(disk_p.read_bytes())
            entry["file_digests"] = new_digests
            if "upstream_digests" in entry:
                entry["upstream_digests"] = meta["upstream_digests"]

        try:
            save_lock(root, lock)
            audit_rc = run_audit(root)
        except Exception as exc:
            audit_rc = 1
            print(f"[ERROR] audit_skills.py failed to execute ({exc}); rolling back...")

        if audit_rc != 0:
            lockfile_path(root).write_bytes(orig_lock_bytes)
            print(f"[ROLLBACK] audit_skills.py failed; restored skills/upstreams.lock.json and kept {staging_dir.relative_to(root)}")
            return 1

        shutil.rmtree(staging_dir, ignore_errors=True)
        print(f"[ACCEPT-STAGED] Updated lockfile for {eid} -> {meta['latest_sha'][:8]}")
        return 0

    latest = fetch_latest_commit(up["repo"], up["branch"])
    latest_sha = latest["sha"]
    tracked = tracked_upstream_files(entry)
    fetched: dict[str, bytes] = {}
    up_digests: dict[str, str] = {}
    baseline_map = entry.get("file_digests", {}) if mode == "mirror" else (entry.get("upstream_digests") or {})
    changed_upstream: list[str] = []

    for rel_f in tracked:
        raw_bytes = http_get_bytes(build_raw_url(up["repo"], latest_sha, up["path"], rel_f))
        fetched[rel_f] = raw_bytes
        dg = sha256_lf_bytes(raw_bytes)
        up_digests[rel_f] = dg
        if dg != baseline_map.get(rel_f):
            changed_upstream.append(rel_f)

    if not args.apply:
        print(f"[DRY-RUN] {eid} ({mode}): pinned={entry['pinned_commit'][:8]} -> latest={latest_sha[:8]}")
        for rel_f, dg in up_digests.items():
            state = "CHANGED" if rel_f in changed_upstream else "SAME"
            print(f"  - {rel_f}: {state} ({dg[:18]}...)")
        print("Re-run with --apply to apply (mirror) or stage (adapted-fork / absorbed-rules).")
        return 0

    now = utc_now_iso()
    if mode == "mirror":
        orig_lock_bytes = lockfile_path(root).read_bytes()
        file_snapshots: dict[Path, bytes | None] = {}
        try:
            for rel_f, raw_bytes in fetched.items():
                dest = root / "skills" / entry["local_skill"] / rel_f
                file_snapshots[dest] = dest.read_bytes() if dest.exists() else None
                dest.parent.mkdir(parents=True, exist_ok=True)
                dest.write_bytes(raw_bytes)
            entry["pinned_commit"] = latest_sha
            entry["file_digests"] = up_digests
            entry["last_checked_at"] = now
            entry["last_upgraded_at"] = now
            save_lock(root, lock)
            audit_rc = run_audit(root)
        except Exception as exc:
            audit_rc = 1
            print(f"[ERROR] Mirror upgrade raised {exc}; rolling back...")

        if audit_rc != 0:
            for dest, orig in file_snapshots.items():
                if orig is None:
                    dest.unlink(missing_ok=True)
                else:
                    dest.write_bytes(orig)
            lockfile_path(root).write_bytes(orig_lock_bytes)
            print(f"[ROLLBACK] Mirror upgrade for {eid} failed audit; restored all files and skills/upstreams.lock.json")
            return 1

        print(f"[UPGRADED] {eid} (mirror) -> {latest_sha[:8]}")
        return 0

    # adapted-fork / absorbed-rules: stage safely without overwriting local patches
    staging_dir.mkdir(parents=True, exist_ok=True)
    pre_local = current_target_digests(root, entry)
    diff_report = [
        f"# Staged Upgrade for `{eid}` (`{mode}`)",
        f"- Upstream: `{up['repo']}@{up['branch']}` (`{latest_sha}`)",
        f"- Changed upstream files: `{changed_upstream}`",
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
        json.dumps(
            {
                "latest_sha": latest_sha,
                "upstream_digests": up_digests,
                "upstream_changed_files": changed_upstream,
                "pre_stage_local_digests": pre_local,
            },
            indent=2,
        )
        + "\n",
        encoding="utf-8",
    )
    print(f"[STAGED] {eid} ({mode}) written to {staging_dir.relative_to(root)}")
    print(
        f"Review/merge changes, then run: "
        f"python skills/motion-video-director/scripts/sync_upstream_skills.py upgrade {eid} --accept-staged"
    )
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
    sp_up.add_argument("--no-local-changes-needed", action="store_true", help="Allow --accept-staged when no local edits are needed")
    sp_up.add_argument("--reason", help="Justification required with --no-local-changes-needed")
    sp_up.set_defaults(func=cmd_upgrade)
    return p


def main() -> int:
    parser = build_parser()
    args = parser.parse_args()
    return args.func(args)


if __name__ == "__main__":
    sys.exit(main())
