"""Generate deterministic npm SBOM and license-notice evidence for release archives."""

from __future__ import annotations

import json
from pathlib import Path
import subprocess
from typing import Any
from urllib.parse import quote

NOTICE_PREFIXES = ("license", "licence", "copying", "notice", "copyright")


def _production_packages(root: Path) -> list[dict[str, Any]]:
    result = subprocess.run(
        ["pnpm", "licenses", "list", "--json", "--prod"],
        cwd=root,
        check=True,
        capture_output=True,
        text=True,
    )
    grouped = json.loads(result.stdout)
    packages: dict[tuple[str, str], dict[str, Any]] = {}
    for license_expression, entries in sorted(grouped.items()):
        for entry in entries:
            for package_path_text in entry.get("paths", []):
                package_path = Path(package_path_text)
                metadata = json.loads((package_path / "package.json").read_text(encoding="utf-8"))
                name = metadata["name"]
                version = metadata["version"]
                key = (name, version)
                if key not in packages:
                    packages[key] = {
                        "name": name,
                        "version": version,
                        "license": license_expression,
                        "path": package_path,
                        "homepage": entry.get("homepage", ""),
                    }
    return [packages[key] for key in sorted(packages)]


def _license_files(package_path: Path) -> list[Path]:
    return sorted(
        path
        for path in package_path.iterdir()
        if path.is_file() and path.name.lower().startswith(NOTICE_PREFIXES)
    )


def build_release_evidence(root: Path) -> tuple[str, str]:
    package_json = json.loads((root / "package.json").read_text(encoding="utf-8"))
    direct = set(package_json.get("dependencies", {}))
    packages = _production_packages(root)
    components = []
    notices = [
        "OpenStor Console third-party npm notices",
        "",
        "The production npm packages bundled into the static export retain their own licenses.",
        "Package versions and license texts are collected from the frozen pnpm installation.",
        "",
    ]
    for package in packages:
        components.append(
            {
                "type": "library",
                "bom-ref": f"pkg:npm/{quote(package['name'], safe='')}@{package['version']}",
                "name": package["name"],
                "version": package["version"],
                "scope": "required",
                "licenses": [{"license": {"name": package["license"]}}],
                "purl": f"pkg:npm/{quote(package['name'], safe='')}@{package['version']}",
                "properties": [
                    {"name": "openstor:direct", "value": str(package["name"] in direct).lower()},
                ],
            }
        )
        notices.extend(
            [
                "=" * 78,
                f"{package['name']} {package['version']}",
                f"Declared license: {package['license']}",
                f"Direct runtime dependency: {str(package['name'] in direct).lower()}",
            ]
        )
        if package["homepage"]:
            notices.append(f"Homepage: {package['homepage']}")
        license_files = _license_files(package["path"])
        if not license_files:
            notices.append("No standalone license or notice file was present in the npm package.")
        for license_file in license_files:
            notices.extend(
                [
                    f"File: {license_file.name}",
                    license_file.read_text(encoding="utf-8").rstrip(),
                ]
            )
        notices.append("")
    sbom = {
        "bomFormat": "CycloneDX",
        "specVersion": "1.5",
        "version": 1,
        "metadata": {
            "component": {
                "type": "application",
                "name": package_json["name"],
                "version": package_json["version"],
            },
        },
        "components": components,
    }
    return (
        json.dumps(sbom, indent=2, sort_keys=True, ensure_ascii=False) + "\n",
        "\n".join(notices).rstrip() + "\n",
    )
