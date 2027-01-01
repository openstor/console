#!/usr/bin/env python3
"""Build the OpenStor Console static export and package a versioned static asset zip."""

from __future__ import annotations

import argparse
import datetime as dt
import hashlib
import json
import os
from pathlib import Path
import re
import subprocess
import sys
import zipfile

from release_evidence import build_release_evidence

ROOT = Path(__file__).resolve().parent.parent
UPSTREAM = {
    "repository": "https://github.com/rustfs/console",
    "tag": "v0.1.52",
    "commit": "dea797f2e4e38a1295a9612aef96d7b9d3dacda7",
}
BASE_PATH = "/openstor/console"


def safe_tag(value: str) -> str:
    if not value or "/" in value or "\\" in value or ".." in value or not re.fullmatch(r"[A-Za-z0-9._-]+", value):
        raise SystemExit(f"Invalid release tag: {value!r}")
    if value.lower() in {"latest", "head", "main", "master"}:
        raise SystemExit(f"Floating release tag is not allowed: {value!r}")
    return value


def git_commit(*args: str) -> str:
    result = subprocess.run(
        ["git", *args],
        cwd=ROOT,
        check=True,
        capture_output=True,
        text=True,
    )
    return result.stdout.strip()


def source_commit(tag: str) -> str:
    head = git_commit("rev-parse", "HEAD")
    configured = os.environ.get("OPENSTOR_CONSOLE_BUILD_COMMIT", head)
    if configured != head:
        raise SystemExit(f"Build commit {configured!r} does not match checked-out HEAD {head!r}")
    if tag != "dev":
        try:
            tagged = git_commit("rev-parse", "--verify", f"refs/tags/{tag}^{{commit}}")
        except subprocess.CalledProcessError as error:
            raise SystemExit(f"Release tag {tag!r} does not resolve to an existing Git commit") from error
        if tagged != head:
            raise SystemExit(f"Release tag {tag!r} points to {tagged}, not checked-out HEAD {head}")
    return head


def ensure_clean_worktree() -> None:
    status = git_commit("status", "--porcelain", "--untracked-files=all")
    if status.strip():
        raise SystemExit("Release packaging for a non-dev tag requires a clean Git worktree")


def run_build(tag: str, commit: str) -> None:
    env = os.environ.copy()
    env["OPENSTOR_CONSOLE_BASE_PATH"] = BASE_PATH
    env["OPENSTOR_CONSOLE_BUILD_VERSION"] = tag
    env["OPENSTOR_CONSOLE_BUILD_COMMIT"] = commit
    subprocess.run(["pnpm", "build"], cwd=ROOT, env=env, check=True)


def static_root(static_root_arg: str | None = None) -> Path:
    out = Path(static_root_arg).resolve() if static_root_arg else ROOT / "out"
    nested = out / BASE_PATH.lstrip("/")
    if (nested / "index.html").is_file():
        return nested
    if (out / "index.html").is_file():
        return out
    raise SystemExit("Static export is missing index.html")


def sha256_file(path: Path) -> str:
    digest = hashlib.sha256()
    with path.open("rb") as handle:
        for chunk in iter(lambda: handle.read(1024 * 1024), b""):
            digest.update(chunk)
    return digest.hexdigest()


def main() -> int:
    parser = argparse.ArgumentParser()
    parser.add_argument("--tag", default="dev", help="release tag (default: dev)")
    parser.add_argument("--out", default="dist", help="output directory (default: dist)")
    parser.add_argument("--skip-build", action="store_true", help="package existing out/ export")
    parser.add_argument("--static-root", help=argparse.SUPPRESS)
    parser.add_argument(
        "--allow-dirty-source", action="store_true",
        help="allow packaging uncommitted source for local rehearsal builds only (never official releases)",
    )
    args = parser.parse_args()
    tag = safe_tag(args.tag)
    commit = source_commit(tag)
    if tag != "dev" and not args.allow_dirty_source:
        ensure_clean_worktree()

    if not args.skip_build:
        run_build(tag, commit)
    if tag != "dev" and not args.allow_dirty_source:
        ensure_clean_worktree()
    root = static_root(args.static_root)
    out_dir = (ROOT / args.out).resolve()
    out_dir.mkdir(parents=True, exist_ok=True)
    zip_path = out_dir / f"openstor-console-{tag}.zip"
    if zip_path.exists():
        zip_path.unlink()

    build_time = dt.datetime.now(dt.timezone.utc).replace(microsecond=0).isoformat().replace("+00:00", "Z")
    provenance = {
        "schemaVersion": 1,
        "name": "openstor-console",
        "tag": tag,
        "upstream": UPSTREAM,
        "license": "Apache-2.0",
        "basePath": BASE_PATH,
        "source": {
            "repository": "https://github.com/openstor/console",
            "commit": commit,
            **({"tag": tag} if tag != "dev" else {}),
        },
        "modifications": [
            "Rebranded UI, assets and runtime paths to OpenStor.",
            "Adapted retained management flows to OpenStor Admin v3 and S3/STS APIs.",
            "Added /openstor/console/runtime-config.json bootstrap and explicit endpoint validation.",
            "Replaced persistent credential storage with root memory-only and IAM/OIDC sessionStorage sessions.",
            "Removed unsupported Admin V4/V5 and RustFS-only product surfaces.",
            "Added static asset packaging with licenses, npm notices, SBOM, checksum and provenance.",
        ],
        "build": {
            "builtAt": build_time,
            "basePath": BASE_PATH,
            "version": tag,
            "commit": commit,
            "node": subprocess.check_output(["node", "--version"], text=True).strip(),
        },
    }

    included: list[tuple[Path, str]] = []
    for path in sorted(p for p in root.rglob("*") if p.is_file()):
        included.append((path, path.relative_to(root).as_posix()))
    for name in ("LICENSE", "NOTICE", "CREDITS"):
        path = ROOT / name
        if not path.is_file():
            raise SystemExit(f"Missing required licensing file: {name}")
        included.append((path, name))
    for path in sorted((ROOT / "assets" / "licenses").glob("*.txt")):
        included.append((path, f"licenses/{path.name}"))
    sbom_json, npm_notices = build_release_evidence(ROOT)

    with zipfile.ZipFile(zip_path, "w", compression=zipfile.ZIP_DEFLATED, compresslevel=6) as archive:
        for path, arcname in included:
            archive.write(path, arcname)
        archive.writestr("provenance.json", json.dumps(provenance, indent=2, sort_keys=True) + "\n")
        archive.writestr("sbom.json", sbom_json)
        archive.writestr("THIRD_PARTY_NOTICES.txt", npm_notices)

    with zipfile.ZipFile(zip_path) as archive:
        names = archive.namelist()
    if "index.html" not in names:
        raise SystemExit("Packaged zip is missing root index.html")
    for required in (
        "LICENSE",
        "NOTICE",
        "CREDITS",
        "provenance.json",
        "sbom.json",
        "THIRD_PARTY_NOTICES.txt",
        "licenses/Archivo-OFL.txt",
        "licenses/Geist-OFL.txt",
        "licenses/Geist-Mono-OFL.txt",
    ):
        if required not in names:
            raise SystemExit(f"Packaged zip is missing {required}")

    digest = sha256_file(zip_path)
    checksum_path = zip_path.with_suffix(zip_path.suffix + ".sha256")
    checksum_path.write_text(f"{digest}  {zip_path.name}\n", encoding="utf-8")
    print(f"Created {zip_path}")
    print(f"SHA256 {digest}")
    print(f"Files {len(names)}")
    return 0


if __name__ == "__main__":
    sys.exit(main())
