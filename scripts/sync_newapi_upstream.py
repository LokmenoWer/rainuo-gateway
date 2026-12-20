#!/usr/bin/env python3
"""
Rainuo <-> QuantumNous/new-api layered upstream sync tool.

Supports independent core and web watermarks tracked in new-api/.upstream-sync.json,
dry-run diff/3-way-merge classification (--check), working-tree application (--apply),
Rainuo invariant verification (--verify-invariants), and watermark updates (--update-watermark).
"""

from __future__ import annotations

import argparse
import dataclasses
import datetime as dt
import json
import os
import re
import signal
import subprocess
import sys
import tempfile
from pathlib import Path
from typing import Any


CONFLICT_MARKER_RE = re.compile(rb"^(<<<<<<< |=======$|>>>>>>> )", re.MULTILINE)
SEMVER_TAG_RE = re.compile(
    r"^refs/tags/v(?P<major>\d+)\.(?P<minor>\d+)\.(?P<patch>\d+)(?:-(?P<pre>[0-9A-Za-z.-]+))?$"
)


class SyncError(RuntimeError):
    """Raised on recoverable operational or validation errors."""


@dataclasses.dataclass(frozen=True)
class UpstreamChange:
    path: str
    status: str  # A, M, D, T
    base_mode: str
    target_mode: str
    base_blob: str
    target_blob: str


@dataclasses.dataclass
class FilePlan:
    path: str
    layer: str
    category: str
    upstream_status: str
    base_mode: str
    target_mode: str
    base_blob: str
    target_blob: str
    conflict_hunks: int = 0
    note: str = ""


def run_git(
    repo_root: Path,
    args: list[str],
    *,
    check: bool = True,
    capture_text: bool = True,
) -> subprocess.CompletedProcess[Any]:
    cmd = ["git", "-C", str(repo_root), *args]
    proc = subprocess.run(
        cmd,
        stdout=subprocess.PIPE,
        stderr=subprocess.PIPE,
        text=capture_text,
        check=False,
    )
    if check and proc.returncode != 0:
        stderr = proc.stderr if isinstance(proc.stderr, str) else proc.stderr.decode("utf-8", "replace")
        raise SyncError(f"git command failed ({' '.join(cmd)}): {stderr.strip()}")
    return proc


def load_config(config_path: Path) -> dict[str, Any]:
    if not config_path.exists():
        raise SyncError(f"Missing sync config: {config_path}")
    with config_path.open("r", encoding="utf-8") as fh:
        return json.load(fh)


def save_config(config_path: Path, data: dict[str, Any]) -> None:
    content = json.dumps(data, indent=2, ensure_ascii=False) + "\n"
    config_path.write_text(content, encoding="utf-8")


def parse_semver_key(ref: str) -> tuple[int, int, int, int, tuple[tuple[int, Any], ...]] | None:
    match = SEMVER_TAG_RE.match(ref)
    if not match:
        return None
    major = int(match.group("major"))
    minor = int(match.group("minor"))
    patch = int(match.group("patch"))
    pre = match.group("pre")
    if not pre:
        return (major, minor, patch, 1, ())
    parts: list[tuple[int, Any]] = []
    for part in re.split(r"[.-]", pre):
        if not part:
            continue
        if part.isdigit():
            parts.append((0, int(part)))
        else:
            parts.append((1, part))
    return (major, minor, patch, 0, tuple(parts))


def ensure_remote(repo_root: Path, remote_name: str, upstream_repo: str) -> dict[str, str]:
    proc = run_git(repo_root, ["remote", "get-url", remote_name], check=False)
    action = "unchanged"
    if proc.returncode != 0:
        run_git(repo_root, ["remote", "add", "--no-tags", remote_name, upstream_repo])
        action = "added"
    elif proc.stdout.strip() != upstream_repo:
        run_git(repo_root, ["remote", "set-url", remote_name, upstream_repo])
        action = "updated"
    run_git(repo_root, ["config", f"remote.{remote_name}.tagOpt", "--no-tags"])
    return {"remote": remote_name, "url": upstream_repo, "action": action, "tagOpt": "--no-tags"}


def resolve_target(
    repo_root: Path,
    remote_name: str,
    target: str,
    *,
    allow_remote_lookup: bool = True,
) -> tuple[str, str, str | None]:
    """Return (commit_sha, display_ref, fetch_ref)."""
    if target == "latest-tag":
        proc = run_git(
            repo_root,
            ["ls-remote", "--tags", "--refs", remote_name, "refs/tags/v*"],
        )
        candidates: list[tuple[tuple[int, int, int, int, tuple[tuple[int, Any], ...]], str, str]] = []
        for line in proc.stdout.splitlines():
            if not line.strip():
                continue
            sha, ref = line.split("\t", 1)
            key = parse_semver_key(ref)
            if key is not None:
                candidates.append((key, sha.strip(), ref.strip()))
        if not candidates:
            raise SyncError(f"No semver v* tags found on remote {remote_name}")
        _, best_sha, best_ref = max(candidates, key=lambda item: item[0])
        tag_name = best_ref.removeprefix("refs/tags/")
        return best_sha, tag_name, best_ref

    if re.fullmatch(r"[0-9a-fA-F]{40}", target):
        return target.lower(), target.lower(), target.lower()

    if allow_remote_lookup:
        proc = run_git(
            repo_root,
            [
                "ls-remote",
                remote_name,
                f"refs/tags/{target}",
                f"refs/heads/{target}",
                target,
            ],
            check=False,
        )
        if proc.returncode == 0 and proc.stdout.strip():
            # Prefer exact tag over head if both exist
            entries: list[tuple[str, str]] = []
            for line in proc.stdout.splitlines():
                if not line.strip():
                    continue
                sha, ref = line.split("\t", 1)
                entries.append((sha.strip(), ref.strip()))
            for priority_ref in (f"refs/tags/{target}", f"refs/heads/{target}", target):
                for sha, ref in entries:
                    if ref == priority_ref:
                        return sha, target, ref
            sha, ref = entries[0]
            return sha, target, ref

    local = run_git(repo_root, ["rev-parse", "--verify", f"{target}^{{commit}}"], check=False)
    if local.returncode == 0:
        return local.stdout.strip(), target, None

    raise SyncError(f"Unable to resolve target {target!r} locally or on remote {remote_name}")


def ensure_commit_fetched(
    repo_root: Path,
    remote_name: str,
    sha: str,
    fetch_ref: str | None = None,
) -> None:
    check_proc = run_git(repo_root, ["cat-file", "-e", f"{sha}^{{commit}}"], check=False)
    if check_proc.returncode == 0:
        return
    ref_arg = fetch_ref if fetch_ref else sha
    run_git(
        repo_root,
        ["fetch", "--no-tags", "--filter=blob:none", remote_name, ref_arg],
    )
    verify_proc = run_git(repo_root, ["cat-file", "-e", f"{sha}^{{commit}}"], check=False)
    if verify_proc.returncode != 0:
        raise SyncError(f"Commit {sha} still unavailable after fetching {ref_arg} from {remote_name}")


def path_in_single_scope(rel_path: str, scope_cfg: dict[str, Any]) -> bool:
    rel_path = rel_path.lstrip("/")
    if rel_path in set(scope_cfg.get("exclude_exact", [])):
        return False
    for prefix in scope_cfg.get("exclude_prefixes", []):
        if prefix and rel_path.startswith(prefix):
            return False
    include_prefixes = scope_cfg.get("include_prefixes", [])
    for prefix in include_prefixes:
        if prefix == "" or rel_path.startswith(prefix):
            return True
    return False


def resolve_scope_layers(config: dict[str, Any], scope_name: str) -> list[tuple[str, str]]:
    """Return [(sub_scope_name, watermark_layer), ...]."""
    scopes = config["scopes"]
    if scope_name not in scopes:
        raise SyncError(f"Unknown scope: {scope_name}")
    cfg = scopes[scope_name]
    if "composite_of" in cfg:
        layers: list[tuple[str, str]] = []
        for sub_name in cfg["composite_of"]:
            layers.append((sub_name, scopes[sub_name]["watermark_layer"]))
        return layers
    return [(scope_name, cfg["watermark_layer"])]


def path_in_scope(rel_path: str, config: dict[str, Any], scope_name: str) -> bool:
    scopes = config["scopes"]
    cfg = scopes[scope_name]
    if "composite_of" in cfg:
        return any(path_in_single_scope(rel_path, scopes[sub]) for sub in cfg["composite_of"])
    return path_in_single_scope(rel_path, cfg)


def get_dirty_paths_in_scope(
    repo_root: Path,
    subdir: str,
    config: dict[str, Any],
    scope_name: str,
) -> list[str]:
    proc = run_git(
        repo_root,
        ["status", "--porcelain=v1", "-z", "-uall", "--", f"{subdir}/"],
        capture_text=False,
    )
    raw = proc.stdout
    tokens = raw.split(b"\x00")
    dirty: list[str] = []
    idx = 0
    prefix = f"{subdir}/"
    while idx < len(tokens):
        entry = tokens[idx]
        idx += 1
        if not entry:
            continue
        text = entry.decode("utf-8", "surrogateescape")
        status_xy = text[:2]
        path_str = text[3:]
        paths_to_check = [path_str]
        if "R" in status_xy or "C" in status_xy:
            if idx < len(tokens):
                paths_to_check.append(tokens[idx].decode("utf-8", "surrogateescape"))
                idx += 1
        for p in paths_to_check:
            if p.startswith(prefix):
                rel = p[len(prefix):]
                if path_in_scope(rel, config, scope_name):
                    dirty.append(p)
    return sorted(set(dirty))


def get_head_tree_map(repo_root: Path, subdir: str) -> dict[str, tuple[str, str]]:
    """Return {rel_path_under_subdir: (mode, blob_sha)} for HEAD."""
    proc = run_git(
        repo_root,
        ["ls-tree", "-r", "-z", "HEAD", "--", f"{subdir}/"],
        capture_text=False,
    )
    tree: dict[str, tuple[str, str]] = {}
    prefix = f"{subdir}/"
    for entry in proc.stdout.split(b"\x00"):
        if not entry:
            continue
        meta, path_bytes = entry.split(b"\t", 1)
        mode_b, obj_type_b, sha_b = meta.split(b" ")
        if obj_type_b != b"blob":
            continue
        full_path = path_bytes.decode("utf-8", "surrogateescape")
        if full_path.startswith(prefix):
            rel = full_path[len(prefix):]
            tree[rel] = (mode_b.decode("ascii"), sha_b.decode("ascii"))
    return tree


def get_dirty_map(repo_root: Path, subdir: str) -> set[str]:
    """Return set of rel_paths under subdir that differ in working tree vs HEAD."""
    proc = run_git(
        repo_root,
        ["status", "--porcelain=v1", "-z", "-uall", "--", f"{subdir}/"],
        capture_text=False,
    )
    dirty_rels: set[str] = set()
    tokens = proc.stdout.split(b"\x00")
    idx = 0
    prefix = f"{subdir}/"
    while idx < len(tokens):
        entry = tokens[idx]
        idx += 1
        if not entry:
            continue
        text = entry.decode("utf-8", "surrogateescape")
        status_xy = text[:2]
        path_str = text[3:]
        candidates = [path_str]
        if "R" in status_xy or "C" in status_xy:
            if idx < len(tokens):
                candidates.append(tokens[idx].decode("utf-8", "surrogateescape"))
                idx += 1
        for p in candidates:
            if p.startswith(prefix):
                dirty_rels.add(p[len(prefix):])
    return dirty_rels


def get_local_blob_state(
    repo_root: Path,
    subdir: str,
    rel_path: str,
    head_tree: dict[str, tuple[str, str]],
    dirty_rels: set[str],
) -> tuple[bool, str | None, str | None, bytes | None]:
    """
    Return (exists, mode, blob_sha, raw_bytes_if_read).
    Uses HEAD:new-api/<rel_path> when clean, or working tree file when dirty.
    """
    if rel_path not in dirty_rels:
        if rel_path not in head_tree:
            return (False, None, None, None)
        mode, sha = head_tree[rel_path]
        return (True, mode, sha, None)

    disk_path = repo_root / subdir / rel_path
    if not disk_path.exists() or disk_path.is_dir():
        return (False, None, None, None)
    if disk_path.is_symlink():
        mode = "120000"
        raw = os.readlink(disk_path).encode("utf-8")
    else:
        mode = "100755" if os.access(disk_path, os.X_OK) else "100644"
        raw = disk_path.read_bytes()
    proc = subprocess.run(
        ["git", "-C", str(repo_root), "hash-object", "--stdin"],
        input=raw,
        stdout=subprocess.PIPE,
        stderr=subprocess.PIPE,
        check=True,
    )
    sha = proc.stdout.decode("ascii").strip()
    return (True, mode, sha, raw)


def read_git_blob(repo_root: Path, blob_sha: str) -> bytes:
    proc = run_git(repo_root, ["cat-file", "blob", blob_sha], capture_text=False)
    return proc.stdout


def get_local_bytes(
    repo_root: Path,
    subdir: str,
    rel_path: str,
    head_tree: dict[str, tuple[str, str]],
    dirty_rels: set[str],
    cached_bytes: bytes | None,
) -> bytes:
    if cached_bytes is not None:
        return cached_bytes
    if rel_path not in dirty_rels:
        _, sha = head_tree[rel_path]
        return read_git_blob(repo_root, sha)
    return (repo_root / subdir / rel_path).read_bytes()


def diff_upstream_trees(
    repo_root: Path,
    base_commit: str,
    target_commit: str,
) -> list[UpstreamChange]:
    if base_commit == target_commit:
        return []
    proc = run_git(
        repo_root,
        ["diff-tree", "-r", "--no-renames", "-z", base_commit, target_commit],
        capture_text=False,
    )
    raw = proc.stdout
    if not raw:
        return []
    tokens = raw.split(b"\x00")
    changes: list[UpstreamChange] = []
    idx = 0
    while idx < len(tokens):
        meta_b = tokens[idx]
        idx += 1
        if not meta_b:
            continue
        meta = meta_b.decode("ascii")
        # Format: :<old_mode> <new_mode> <old_sha> <new_sha> <status>
        if not meta.startswith(":"):
            continue
        parts = meta[1:].split(" ")
        if len(parts) < 5 or idx >= len(tokens):
            continue
        old_mode, new_mode, old_sha, new_sha, status = parts[:5]
        path_str = tokens[idx].decode("utf-8", "surrogateescape")
        idx += 1
        changes.append(
            UpstreamChange(
                path=path_str,
                status=status[0],
                base_mode=old_mode,
                target_mode=new_mode,
                base_blob=old_sha,
                target_blob=new_sha,
            )
        )
    return changes


def run_three_way_merge(
    repo_root: Path,
    local_bytes: bytes,
    base_bytes: bytes,
    target_bytes: bytes,
    target_label: str,
) -> tuple[int, bytes, bool]:
    """
    Run `git merge-file -p -L rainuo -L upstream-base -L upstream-<target>`.
    Returns (conflict_hunk_count, merged_bytes, is_binary_conflict).
    """
    with tempfile.TemporaryDirectory(prefix="rainuo_merge_") as tmpdir:
        tmp = Path(tmpdir)
        local_f = tmp / "local"
        base_f = tmp / "base"
        target_f = tmp / "target"
        local_f.write_bytes(local_bytes)
        base_f.write_bytes(base_bytes)
        target_f.write_bytes(target_bytes)

        proc = subprocess.run(
            [
                "git",
                "-C",
                str(repo_root),
                "merge-file",
                "-p",
                "-L",
                "rainuo",
                "-L",
                "upstream-base",
                "-L",
                f"upstream-{target_label}",
                str(local_f),
                str(base_f),
                str(target_f),
            ],
            stdout=subprocess.PIPE,
            stderr=subprocess.PIPE,
            check=False,
        )
        if proc.returncode == 0:
            return (0, proc.stdout, False)
        if proc.returncode > 0 and proc.stdout:
            hunks = len(re.findall(rb"^<<<<<<< ", proc.stdout, re.MULTILINE))
            if hunks == 0:
                hunks = proc.returncode
            return (hunks, proc.stdout, False)
        # Binary or merge-file hard failure (e.g. cannot merge binary files)
        return (1, b"", True)


def classify_change(
    repo_root: Path,
    subdir: str,
    change: UpstreamChange,
    layer: str,
    target_label: str,
    head_tree: dict[str, tuple[str, str]],
    dirty_rels: set[str],
    *,
    return_merged_bytes: bool = False,
) -> tuple[FilePlan, bytes | None]:
    exists, local_mode, local_sha, cached_local = get_local_blob_state(
        repo_root, subdir, change.path, head_tree, dirty_rels
    )
    status = change.status

    if status == "A":
        if not exists:
            return (
                FilePlan(
                    path=change.path,
                    layer=layer,
                    category="fast_forward_add",
                    upstream_status=status,
                    base_mode=change.base_mode,
                    target_mode=change.target_mode,
                    base_blob=change.base_blob,
                    target_blob=change.target_blob,
                ),
                None,
            )
        if local_sha == change.target_blob and local_mode == change.target_mode:
            return (
                FilePlan(
                    path=change.path,
                    layer=layer,
                    category="already_identical",
                    upstream_status=status,
                    base_mode=change.base_mode,
                    target_mode=change.target_mode,
                    base_blob=change.base_blob,
                    target_blob=change.target_blob,
                ),
                None,
            )
        if local_sha == change.target_blob:
            return (
                FilePlan(
                    path=change.path,
                    layer=layer,
                    category="fast_forward_modify",
                    upstream_status=status,
                    base_mode=change.base_mode,
                    target_mode=change.target_mode,
                    base_blob=change.base_blob,
                    target_blob=change.target_blob,
                    note=f"mode change {local_mode} -> {change.target_mode}",
                ),
                None,
            )
        # Both upstream and Rainuo added different content at the same path
        local_bytes = get_local_bytes(repo_root, subdir, change.path, head_tree, dirty_rels, cached_local)
        target_bytes = read_git_blob(repo_root, change.target_blob)
        hunks, merged, is_bin = run_three_way_merge(repo_root, local_bytes, b"", target_bytes, target_label)
        cat = "three_way_clean" if hunks == 0 else "three_way_conflict"
        note = "both added; binary conflict" if is_bin else "both added"
        return (
            FilePlan(
                path=change.path,
                layer=layer,
                category=cat,
                upstream_status=status,
                base_mode=change.base_mode,
                target_mode=change.target_mode,
                base_blob=change.base_blob,
                target_blob=change.target_blob,
                conflict_hunks=hunks,
                note=note,
            ),
            merged if return_merged_bytes else None,
        )

    if status == "D":
        if not exists:
            return (
                FilePlan(
                    path=change.path,
                    layer=layer,
                    category="already_identical",
                    upstream_status=status,
                    base_mode=change.base_mode,
                    target_mode=change.target_mode,
                    base_blob=change.base_blob,
                    target_blob=change.target_blob,
                ),
                None,
            )
        if local_sha == change.base_blob:
            return (
                FilePlan(
                    path=change.path,
                    layer=layer,
                    category="fast_forward_delete",
                    upstream_status=status,
                    base_mode=change.base_mode,
                    target_mode=change.target_mode,
                    base_blob=change.base_blob,
                    target_blob=change.target_blob,
                ),
                None,
            )
        return (
            FilePlan(
                path=change.path,
                layer=layer,
                category="delete_modify_conflict",
                upstream_status=status,
                base_mode=change.base_mode,
                target_mode=change.target_mode,
                base_blob=change.base_blob,
                target_blob=change.target_blob,
                conflict_hunks=1,
                note="upstream deleted file modified by Rainuo",
            ),
            None,
        )

    # status in ("M", "T")
    if not exists:
        return (
            FilePlan(
                path=change.path,
                layer=layer,
                category="delete_modify_conflict",
                upstream_status=status,
                base_mode=change.base_mode,
                target_mode=change.target_mode,
                base_blob=change.base_blob,
                target_blob=change.target_blob,
                conflict_hunks=1,
                note="upstream modified file missing locally",
            ),
            None,
        )

    if local_sha == change.target_blob and local_mode == change.target_mode:
        return (
            FilePlan(
                path=change.path,
                layer=layer,
                category="already_identical",
                upstream_status=status,
                base_mode=change.base_mode,
                target_mode=change.target_mode,
                base_blob=change.base_blob,
                target_blob=change.target_blob,
            ),
            None,
        )

    if local_sha == change.base_blob:
        return (
            FilePlan(
                path=change.path,
                layer=layer,
                category="fast_forward_modify",
                upstream_status=status,
                base_mode=change.base_mode,
                target_mode=change.target_mode,
                base_blob=change.base_blob,
                target_blob=change.target_blob,
            ),
            None,
        )

    if local_sha == change.target_blob:
        # Content already matches target, only file mode differs
        return (
            FilePlan(
                path=change.path,
                layer=layer,
                category="fast_forward_modify",
                upstream_status=status,
                base_mode=change.base_mode,
                target_mode=change.target_mode,
                base_blob=change.base_blob,
                target_blob=change.target_blob,
                note=f"mode change {local_mode} -> {change.target_mode}",
            ),
            None,
        )

    # True 3-way overlap: local != base and local != target
    local_bytes = get_local_bytes(repo_root, subdir, change.path, head_tree, dirty_rels, cached_local)
    base_bytes = read_git_blob(repo_root, change.base_blob)
    target_bytes = read_git_blob(repo_root, change.target_blob)
    hunks, merged, is_bin = run_three_way_merge(repo_root, local_bytes, base_bytes, target_bytes, target_label)
    cat = "three_way_clean" if hunks == 0 else "three_way_conflict"
    note = "binary conflict (manual resolution required)" if is_bin else ""
    return (
        FilePlan(
            path=change.path,
            layer=layer,
            category=cat,
            upstream_status=status,
            base_mode=change.base_mode,
            target_mode=change.target_mode,
            base_blob=change.base_blob,
            target_blob=change.target_blob,
            conflict_hunks=hunks,
            note=note,
        ),
        merged if return_merged_bytes else None,
    )


def build_plans(
    repo_root: Path,
    config: dict[str, Any],
    scope_name: str,
    target_sha: str,
    target_label: str,
    *,
    return_merged_bytes: bool = False,
) -> tuple[list[FilePlan], dict[str, bytes], dict[str, str]]:
    subdir = config["subdir"]
    remote_name = config["remote_name"]
    head_tree = get_head_tree_map(repo_root, subdir)
    dirty_rels = get_dirty_map(repo_root, subdir)
    scopes = config["scopes"]
    sub_layers = resolve_scope_layers(config, scope_name)

    plans: list[FilePlan] = []
    merged_blobs: dict[str, bytes] = {}
    base_commits: dict[str, str] = {}

    diff_cache: dict[str, list[UpstreamChange]] = {}
    for sub_scope, layer in sub_layers:
        base_sha = config["watermarks"][layer]["commit"]
        base_commits[layer] = base_sha
        ensure_commit_fetched(repo_root, remote_name, base_sha)
        if base_sha not in diff_cache:
            diff_cache[base_sha] = diff_upstream_trees(repo_root, base_sha, target_sha)

        scope_cfg = scopes[sub_scope]
        for ch in diff_cache[base_sha]:
            if not path_in_single_scope(ch.path, scope_cfg):
                continue
            plan, merged = classify_change(
                repo_root,
                subdir,
                ch,
                layer,
                target_label,
                head_tree,
                dirty_rels,
                return_merged_bytes=return_merged_bytes,
            )
            plans.append(plan)
            if merged is not None:
                merged_blobs[ch.path] = merged

    return plans, merged_blobs, base_commits


def summarize_plans(plans: list[FilePlan]) -> dict[str, int]:
    categories = [
        "fast_forward_add",
        "fast_forward_modify",
        "fast_forward_delete",
        "already_identical",
        "three_way_clean",
        "three_way_conflict",
        "delete_modify_conflict",
    ]
    counts = {cat: 0 for cat in categories}
    for p in plans:
        counts[p.category] = counts.get(p.category, 0) + 1
    counts["total_upstream_changed"] = len(plans)
    counts["overlaps"] = counts["three_way_clean"] + counts["three_way_conflict"]
    counts["pending_changes"] = len(plans) - counts["already_identical"]
    counts["conflicts"] = counts["three_way_conflict"] + counts["delete_modify_conflict"]
    return counts


def update_watermarks(
    config: dict[str, Any],
    config_path: Path,
    scope_name: str,
    target_sha: str,
    target_ref: str,
    *,
    repo_root: Path | None = None,
) -> list[str]:
    sub_layers = resolve_scope_layers(config, scope_name)
    updated_layers: list[str] = []
    now_iso = dt.datetime.now().astimezone().isoformat(timespec="seconds")
    for _, layer in sub_layers:
        if layer in updated_layers:
            continue
        config["watermarks"][layer] = {
            "commit": target_sha,
            "ref": target_ref,
            "synced_at": now_iso,
        }
        updated_layers.append(layer)
        if layer == "core" and target_ref.startswith("v"):
            base_dir = (repo_root / config["subdir"]) if repo_root is not None else config_path.parent
            (base_dir / "VERSION").write_text(f"{target_ref}+rainuo\n", encoding="utf-8")
    save_config(config_path, config)
    return updated_layers


def find_conflict_markers(
    repo_root: Path,
    subdir: str,
    config: dict[str, Any],
    scope_name: str | None = None,
) -> list[str]:
    base_dir = repo_root / subdir
    conflicted: list[str] = []
    for root, dirs, files in os.walk(base_dir):
        rel_root = Path(root).relative_to(base_dir)
        rel_root_str = "" if str(rel_root) == "." else rel_root.as_posix() + "/"
        if scope_name is None:
            # Non-web check: prune web/ and .git
            dirs[:] = [d for d in dirs if not (rel_root_str == "" and d == "web") and d != ".git"]
        else:
            dirs[:] = [d for d in dirs if d != ".git"]
            if scope_name == "core" and rel_root_str == "" and "web" in dirs:
                dirs.remove("web")

        for fname in files:
            rel_path = f"{rel_root_str}{fname}"
            if scope_name is None:
                if rel_path.startswith("web/") or rel_path == ".upstream-sync.json":
                    continue
            else:
                if not path_in_scope(rel_path, config, scope_name):
                    continue
            fpath = Path(root) / fname
            if fpath.is_symlink():
                continue
            try:
                data = fpath.read_bytes()
            except OSError:
                continue
            if b"\x00" in data[:8192]:
                continue
            if CONFLICT_MARKER_RE.search(data):
                conflicted.append(f"{subdir}/{rel_path}")
    return sorted(conflicted)


def apply_plans(
    repo_root: Path,
    subdir: str,
    plans: list[FilePlan],
    merged_blobs: dict[str, bytes],
) -> tuple[int, list[FilePlan]]:
    subdir_root = repo_root / subdir
    applied = 0
    conflicts: list[FilePlan] = []

    for plan in plans:
        dest = subdir_root / plan.path
        if plan.category == "already_identical":
            continue

        if plan.category in ("fast_forward_add", "fast_forward_modify"):
            dest.parent.mkdir(parents=True, exist_ok=True)
            data = read_git_blob(repo_root, plan.target_blob)
            dest.write_bytes(data)
            os.chmod(dest, 0o755 if plan.target_mode == "100755" else 0o644)
            applied += 1
        elif plan.category == "fast_forward_delete":
            if dest.exists() or dest.is_symlink():
                dest.unlink()
                parent = dest.parent
                while parent != subdir_root and parent.is_dir():
                    try:
                        parent.rmdir()
                    except OSError:
                        break
                    parent = parent.parent
                applied += 1
        elif plan.category == "three_way_clean":
            dest.parent.mkdir(parents=True, exist_ok=True)
            dest.write_bytes(merged_blobs[plan.path])
            if plan.target_mode == "100755":
                os.chmod(dest, 0o755)
            applied += 1
        elif plan.category == "three_way_conflict":
            merged = merged_blobs.get(plan.path, b"")
            if merged:
                dest.parent.mkdir(parents=True, exist_ok=True)
                dest.write_bytes(merged)
                if plan.target_mode == "100755":
                    os.chmod(dest, 0o755)
            conflicts.append(plan)
        elif plan.category == "delete_modify_conflict":
            conflicts.append(plan)

    return applied, conflicts


def verify_invariants(repo_root: Path, config: dict[str, Any]) -> tuple[bool, list[dict[str, Any]]]:
    subdir = config["subdir"]
    base_dir = repo_root / subdir
    results: list[dict[str, Any]] = []

    def check_contains(name: str, rel_path: str, patterns: list[str]) -> None:
        fpath = base_dir / rel_path
        if not fpath.is_file():
            results.append({"name": name, "passed": False, "detail": f"Missing file {subdir}/{rel_path}"})
            return
        text = fpath.read_text(encoding="utf-8", errors="replace")
        missing = [p for p in patterns if p not in text]
        results.append(
            {
                "name": name,
                "passed": len(missing) == 0,
                "detail": "ok" if not missing else f"Missing in {subdir}/{rel_path}: {', '.join(missing)}",
            }
        )

    def check_regex(name: str, rel_path: str, regexes: list[str]) -> None:
        fpath = base_dir / rel_path
        if not fpath.is_file():
            results.append({"name": name, "passed": False, "detail": f"Missing file {subdir}/{rel_path}"})
            return
        text = fpath.read_text(encoding="utf-8", errors="replace")
        missing = [rx for rx in regexes if not re.search(rx, text, re.MULTILINE | re.DOTALL)]
        results.append(
            {
                "name": name,
                "passed": len(missing) == 0,
                "detail": "ok" if not missing else f"Pattern missing in {subdir}/{rel_path}: {missing}",
            }
        )

    # 1. SystemName = "Rainuo"
    check_regex("system_name_rainuo", "common/constants.go", [r'SystemName\s*=\s*"Rainuo"'])

    # 2. ContextKeyTokenRecordContext
    check_contains("context_key_token_record", "constant/context_key.go", ["ContextKeyTokenRecordContext"])

    # 3. controller/channel.go
    check_contains(
        "controller_channel_pool_helpers",
        "controller/channel.go",
        [
            "BuildChannelPoolCapacity",
            "redactChannelOtherSettingsSecrets",
            "protectChannelOtherSettingsSecrets",
            "applyDefaultPoolChannelSettings",
        ],
    )

    # 4. controller/channel_authz.go
    check_regex(
        "controller_channel_authz_readonly",
        "controller/channel_authz.go",
        [
            r'channelReadOnlyFields\s*=.*?"pool_capacity"',
            r'func\s+clearChannelReadOnlyFields\b',
        ],
    )

    # 5. controller/relay.go
    check_contains(
        "controller_relay_hooks",
        "controller/relay.go",
        [
            "StartRawContextCapture",
            "FinishRawContext",
            "RecordPoolChannelSuccess",
            "RecordPoolChannelFailure",
            "UpstreamRetryAfterKey",
        ],
    )

    # 6. controller/system_task_handlers.go
    check_contains(
        "controller_system_task_handlers",
        "controller/system_task_handlers.go",
        ["poolSnapshotHandler", "poolReconcileHandler"],
    )

    # 7. model/channel.go
    check_regex(
        "model_channel_pool_capacity",
        "model/channel.go",
        [r"PoolCapacity\s+\*ChannelPoolCapacity"],
    )

    # 8. model/log.go
    check_contains(
        "model_log_context_cleanup",
        "model/log.go",
        ["countOldContextRecords", "deleteOldContextRecordsBatch"],
    )

    # 9. relay/channel/api_request.go
    check_contains(
        "relay_api_request_transport_error",
        "relay/channel/api_request.go",
        ["UpstreamTransportErrorKey"],
    )

    # 10. relaykit/dto/channel_settings.go
    check_contains(
        "relaykit_channel_settings_sub2api",
        "relaykit/dto/channel_settings.go",
        ["Sub2APIGroupID", "Sub2APIAdminAPIKeyEncrypted"],
    )

    # 11. router/api-router.go & middleware/access_token_routes.go
    check_contains(
        "router_pool_and_context_routes",
        "router/api-router.go",
        ['"/pool"', '"/context"'],
    )
    check_contains(
        "middleware_pool_and_context_routes",
        "middleware/access_token_routes.go",
        ["/api/pool/", "/api/log/context"],
    )

    # 12. service/channel_select.go
    check_contains(
        "service_channel_select_pool",
        "service/channel_select.go",
        ["filtersWithPoolAvailability", "IsPoolChannelRoutable"],
    )

    # 13. pkg/jsplugin/host.go & pluginkit/host.go
    check_regex(
        "jsplugin_reserved_pool_route",
        "pkg/jsplugin/host.go",
        [r'var\s+reservedRouteNamespaces\s*=\s*\[\]string\{[^}]*"/pool"'],
    )
    check_regex(
        "pluginkit_reserved_pool_key",
        "pluginkit/host.go",
        [r'var\s+newAPIReservedKeys\s*=\s*\[\]string\{[^}]*"pool"'],
    )

    # 14. Rainuo-owned files exist
    owned_files = [
        "controller/pool.go",
        "service/pool_circuit_breaker.go",
        "service/pool_ops.go",
        "service/pool_reconcile.go",
        "service/sub2api_pool.go",
        "service/sub2api_pool_import.go",
        "service/raw_context.go",
        "service/raw_context_compliance.go",
        "service/raw_context_transform.go",
        "service/raw_context_writer.go",
        "model/context_record.go",
        "model/pool_cost_record.go",
        "setting/operation_setting/pool_setting.go",
        "setting/operation_setting/context_setting.go",
    ]
    missing_owned = [f"{subdir}/{rel}" for rel in owned_files if not (base_dir / rel).is_file()]
    results.append(
        {
            "name": "rainuo_owned_files_exist",
            "passed": len(missing_owned) == 0,
            "detail": "ok" if not missing_owned else f"Missing Rainuo-owned files: {', '.join(missing_owned)}",
        }
    )

    # 15. Zero conflict markers in new-api/ outside new-api/web/
    conflicted = find_conflict_markers(repo_root, subdir, config, scope_name=None)
    results.append(
        {
            "name": "zero_non_web_conflict_markers",
            "passed": len(conflicted) == 0,
            "detail": "ok" if not conflicted else f"Conflict markers found in: {', '.join(conflicted)}",
        }
    )

    # 16. VERSION file aligned with core watermark
    version_path = base_dir / "VERSION"
    core_ref = str(config.get("watermarks", {}).get("core", {}).get("ref", ""))
    if not version_path.is_file():
        results.append(
            {
                "name": "version_file_aligned",
                "passed": False,
                "detail": f"Missing file {subdir}/VERSION",
            }
        )
    else:
        version_text = version_path.read_text(encoding="utf-8", errors="replace").strip()
        if not version_text:
            results.append(
                {
                    "name": "version_file_aligned",
                    "passed": False,
                    "detail": f"Empty file {subdir}/VERSION",
                }
            )
        elif core_ref.startswith("v") and version_text != f"{core_ref}+rainuo":
            results.append(
                {
                    "name": "version_file_aligned",
                    "passed": False,
                    "detail": f"{subdir}/VERSION is {version_text!r}, expected {f'{core_ref}+rainuo'!r}",
                }
            )
        else:
            results.append(
                {
                    "name": "version_file_aligned",
                    "passed": True,
                    "detail": "ok",
                }
            )

    # 17. /status/releases route & access token rule
    router_path = base_dir / "router/api-router.go"
    token_routes_path = base_dir / "middleware/access_token_routes.go"
    missing_route_items: list[str] = []
    if not router_path.is_file():
        missing_route_items.append(f"Missing file {subdir}/router/api-router.go")
    elif '"/status/releases"' not in router_path.read_text(encoding="utf-8", errors="replace"):
        missing_route_items.append(f'Missing "/status/releases" in {subdir}/router/api-router.go')
    if not token_routes_path.is_file():
        missing_route_items.append(f"Missing file {subdir}/middleware/access_token_routes.go")
    elif '"GET /api/status/releases"' not in token_routes_path.read_text(encoding="utf-8", errors="replace"):
        missing_route_items.append(f'Missing "GET /api/status/releases" in {subdir}/middleware/access_token_routes.go')
    results.append(
        {
            "name": "status_releases_route",
            "passed": len(missing_route_items) == 0,
            "detail": "ok" if not missing_route_items else "; ".join(missing_route_items),
        }
    )

    all_passed = all(item["passed"] for item in results)
    return all_passed, results


def print_check_human(
    config: dict[str, Any],
    scope_name: str,
    target_sha: str,
    target_ref: str,
    base_commits: dict[str, str],
    plans: list[FilePlan],
    summary: dict[str, int],
) -> None:
    print(f"Scope: {scope_name}")
    print(f"Target: {target_ref} ({target_sha})")
    for layer, sha in base_commits.items():
        wm = config["watermarks"][layer]
        print(f"Watermark[{layer}]: {wm['ref']} ({sha}) synced_at={wm['synced_at']}")
    print("---")
    print(f"Upstream changed files in scope: {summary['total_upstream_changed']}")
    print(f"  fast_forward_add:       {summary['fast_forward_add']}")
    print(f"  fast_forward_modify:    {summary['fast_forward_modify']}")
    print(f"  fast_forward_delete:    {summary['fast_forward_delete']}")
    print(f"  already_identical:      {summary['already_identical']}")
    print(f"  three_way_clean:        {summary['three_way_clean']}")
    print(f"  three_way_conflict:     {summary['three_way_conflict']}")
    print(f"  delete_modify_conflict: {summary['delete_modify_conflict']}")
    print(f"Overlaps (3-way): {summary['overlaps']} ({summary['three_way_clean']} three_way_clean, {summary['three_way_conflict']} three_way_conflict)")
    print(f"Pending changes:  {summary['pending_changes']}")

    overlaps = [p for p in plans if p.category in ("three_way_clean", "three_way_conflict", "delete_modify_conflict")]
    if overlaps:
        print("\nOverlap / Conflict details:")
        for p in overlaps:
            extra = f" ({p.conflict_hunks} hunks)" if p.conflict_hunks else ""
            note = f" [{p.note}]" if p.note else ""
            print(f"  [{p.category}] {config['subdir']}/{p.path}{extra}{note}")


def build_parser() -> argparse.ArgumentParser:
    parser = argparse.ArgumentParser(
        description="Layered upstream sync tool for Rainuo new-api/ against QuantumNous/new-api."
    )
    mode = parser.add_mutually_exclusive_group()
    mode.add_argument("--check", action="store_true", help="Dry-run report; writes zero workspace files")
    mode.add_argument("--apply", action="store_true", help="Apply upstream sync into working tree")
    mode.add_argument(
        "--update-watermark",
        action="store_true",
        help="Verify zero conflict markers in scope and update new-api/.upstream-sync.json watermark",
    )
    mode.add_argument(
        "--verify-invariants",
        action="store_true",
        help="Verify all Rainuo critical core touchpoints, owned files, and zero conflict markers",
    )

    parser.add_argument(
        "--ensure-remote",
        action="store_true",
        help="Ensure remote newapi-upstream is configured with tagOpt --no-tags",
    )
    parser.add_argument(
        "--scope",
        choices=["core", "web-admin", "web-all", "all"],
        default="core",
        help="Sync scope (default: core)",
    )
    parser.add_argument(
        "--target",
        default="latest-tag",
        help="Upstream target ref, SHA, or 'latest-tag' (default: latest-tag)",
    )
    parser.add_argument(
        "--allow-dirty-scope",
        action="store_true",
        help="Allow --apply even if uncommitted changes exist inside the selected --scope",
    )
    parser.add_argument(
        "--json",
        action="store_true",
        help="Output machine-readable JSON (for --check and --verify-invariants)",
    )
    return parser


def main(argv: list[str] | None = None) -> int:
    parser = build_parser()
    args = parser.parse_args(argv)

    if not any([args.check, args.apply, args.update_watermark, args.verify_invariants, args.ensure_remote]):
        parser.print_help()
        return 1

    repo_root = Path(__file__).resolve().parent.parent
    config_path = repo_root / "new-api" / ".upstream-sync.json"

    try:
        config = load_config(config_path)

        if args.verify_invariants:
            passed, results = verify_invariants(repo_root, config)
            if args.json:
                print(json.dumps({"passed": passed, "checks": results}, indent=2, ensure_ascii=False))
            else:
                for item in results:
                    status = "PASS" if item["passed"] else "FAIL"
                    print(f"[{status}] {item['name']}: {item['detail']}")
                print(f"\nInvariants summary: {sum(1 for r in results if r['passed'])}/{len(results)} passed")
            return 0 if passed else 1

        remote_info = None
        if args.ensure_remote or args.check or args.apply:
            remote_info = ensure_remote(repo_root, config["remote_name"], config["upstream_repo"])
            if args.ensure_remote and not any([args.check, args.apply, args.update_watermark]):
                if args.json:
                    print(json.dumps(remote_info, indent=2))
                else:
                    print(f"Remote {remote_info['remote']} -> {remote_info['url']} ({remote_info['action']}, tagOpt={remote_info['tagOpt']})")
                return 0

        if args.update_watermark:
            conflicted = find_conflict_markers(repo_root, config["subdir"], config, scope_name=args.scope)
            if conflicted:
                print(
                    f"ERROR: Cannot update watermark for scope '{args.scope}'; conflict markers remain in:\n  "
                    + "\n  ".join(conflicted),
                    file=sys.stderr,
                )
                return 2
            target_sha, target_ref, fetch_ref = resolve_target(
                repo_root, config["remote_name"], args.target, allow_remote_lookup=True
            )
            ensure_commit_fetched(repo_root, config["remote_name"], target_sha, fetch_ref)
            updated_layers = update_watermarks(
                config, config_path, args.scope, target_sha, target_ref, repo_root=repo_root
            )
            if args.json:
                print(
                    json.dumps(
                        {
                            "updated_layers": updated_layers,
                            "target_ref": target_ref,
                            "target_commit": target_sha,
                            "watermarks": config["watermarks"],
                        },
                        indent=2,
                        ensure_ascii=False,
                    )
                )
            else:
                print(f"Updated watermark(s) [{', '.join(updated_layers)}] -> {target_ref} ({target_sha})")
            return 0

        # --check or --apply
        target_sha, target_ref, fetch_ref = resolve_target(
            repo_root, config["remote_name"], args.target, allow_remote_lookup=True
        )
        ensure_commit_fetched(repo_root, config["remote_name"], target_sha, fetch_ref)

        if args.apply and not args.allow_dirty_scope:
            dirty_in_scope = get_dirty_paths_in_scope(repo_root, config["subdir"], config, args.scope)
            if dirty_in_scope:
                print(
                    f"ERROR: Uncommitted changes exist inside scope '{args.scope}' "
                    f"(use --allow-dirty-scope to override):\n  " + "\n  ".join(dirty_in_scope),
                    file=sys.stderr,
                )
                return 1

        plans, merged_blobs, base_commits = build_plans(
            repo_root,
            config,
            args.scope,
            target_sha,
            target_ref,
            return_merged_bytes=args.apply,
        )
        summary = summarize_plans(plans)

        if args.check:
            if args.json:
                payload = {
                    "scope": args.scope,
                    "target_ref": target_ref,
                    "target_commit": target_sha,
                    "watermarks": {
                        layer: config["watermarks"][layer]
                        for _, layer in resolve_scope_layers(config, args.scope)
                    },
                    "summary": summary,
                    "files": [dataclasses.asdict(p) for p in plans],
                }
                print(json.dumps(payload, indent=2, ensure_ascii=False))
            else:
                print_check_human(config, args.scope, target_sha, target_ref, base_commits, plans, summary)
            return 0

        # --apply
        applied_count, conflicts = apply_plans(repo_root, config["subdir"], plans, merged_blobs)
        print(f"Applied {applied_count} file(s) for scope '{args.scope}' -> {target_ref} ({target_sha}).")
        if not conflicts:
            updated_layers = update_watermarks(
                config, config_path, args.scope, target_sha, target_ref, repo_root=repo_root
            )
            print(f"Zero conflicts. Updated watermark(s): {', '.join(updated_layers)}.")
            return 0

        print(f"\nCONFLICTS ({len(conflicts)} file(s)) — manual resolution required:", file=sys.stderr)
        for c in conflicts:
            detail = f"{c.conflict_hunks} hunk(s)" if c.category == "three_way_conflict" else c.note
            print(f"  - {config['subdir']}/{c.path} [{c.category}: {detail}]", file=sys.stderr)
        print(
            "\nNext steps:\n"
            f"  1. Resolve all conflict markers in the listed file(s).\n"
            f"  2. Run: python3 scripts/sync_newapi_upstream.py --verify-invariants\n"
            f"  3. Run: python3 scripts/sync_newapi_upstream.py --update-watermark --scope {args.scope} --target {target_ref}",
            file=sys.stderr,
        )
        return 2

    except SyncError as exc:
        print(f"ERROR: {exc}", file=sys.stderr)
        return 1


if __name__ == "__main__":
    if hasattr(signal, "SIGPIPE"):
        signal.signal(signal.SIGPIPE, signal.SIG_DFL)
    sys.exit(main())
