#!/usr/bin/env python3
"""Verify actual dashboard/CLI/server drafts and assemble triple acceptance evidence."""
import argparse
import hashlib
import importlib.util
import json
import os
from pathlib import Path
import re
import subprocess
import sys
import tarfile
import tempfile


ROOT = Path(__file__).resolve().parents[1]
REQUIRED_PROFILE_REPORTS = ('storage.json', 'settings.json', 'features-version-copy.json',
                            'native.json', 'relationship-iam.json', 'real-protocol.json',
                            'oidc-browser.json')


def load_module(name, filename):
    spec = importlib.util.spec_from_file_location(name, ROOT / 'buildscripts' / filename)
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


def require(ok, message):
    if not ok:
        raise ValueError(message)


def sha256_bytes(data):
    return hashlib.sha256(data).hexdigest()


def read_program_bytes(directory, repository, tag):
    directory = Path(directory)
    if repository == 'openstor/dashboard':
        path = directory / 'dashboard-linux-amd64'
        require(path.is_file() and not path.is_symlink(), 'missing dashboard draft binary')
        return path.read_bytes()
    if repository == 'openstor/openstor':
        path = directory / 'openstor-linux-amd64'
        require(path.is_file() and not path.is_symlink(), 'missing server draft binary')
        return path.read_bytes()
    require(repository == 'openstor/openstor-cli', 'unsupported repository')
    stem = f'openstor-cli-{tag}-linux-amd64'
    archive = directory / (stem + '.tar.gz')
    require(archive.is_file() and not archive.is_symlink(), 'missing CLI draft archive')
    with tarfile.open(archive, 'r:gz') as data:
        rows = data.getmembers()
        found = [row for row in rows if row.name == stem + '/openstor-cli']
        require(len(found) == 1 and found[0].isfile()
                and 0 < found[0].size < 256_000_000, 'unsafe or missing CLI draft binary')
        with data.extractfile(found[0]) as stream:
            return stream.read()


def parse_go_version_info(payload):
    if isinstance(payload, list):
        require(len(payload) == 1, 'go version -m -json returned multiple binaries')
        payload = payload[0]
    require(isinstance(payload, dict), 'go version -m -json returned invalid JSON')
    deps = payload.get('Deps', [])
    require(isinstance(deps, list), 'go version -m -json has no dependency list')
    sdk = [row for row in deps if isinstance(row, dict)
           and row.get('Path') == 'github.com/openstor/openstor-sdk/v8']
    require(len(sdk) == 1 and isinstance(sdk[0].get('Version'), str)
            and bool(sdk[0]['Version']), 'SDK module pin missing from release binary')
    kits = [row for row in deps if isinstance(row, dict)
            and row.get('Path') == 'github.com/openstor/openstor-kits']
    require(len(kits) == 1 and isinstance(kits[0].get('Version'), str)
            and bool(kits[0]['Version']), 'Kits module pin missing from release binary')
    settings = {row.get('Key'): row.get('Value') for row in payload.get('Settings', [])
                if isinstance(row, dict)}
    revision = settings.get('vcs.revision')
    modified = settings.get('vcs.modified')
    require(isinstance(revision, str) and bool(re.fullmatch(r'[0-9a-f]{40}', revision)),
            'release binary has no clean VCS revision')
    require(modified in ('true', 'false'), 'release binary has no explicit VCS modified state')
    require(modified == 'false', 'release binary was built from a modified source tree')
    return {'sdkPin': sdk[0]['Version'], 'kitsPin': kits[0]['Version'],
            'vcsRevision': revision, 'vcsModified': False}


def go_version_info(stage, path):
    output = stage.command(['go', 'version', '-m', '-json', str(path)])
    try:
        payload = json.loads(output)
    except (TypeError, ValueError) as exc:
        raise ValueError('go version -m -json returned invalid JSON') from exc
    return parse_go_version_info(payload)


def verify_image_platforms(stage, repository, tag, expected_digest):
    raw = stage.command(['docker', 'buildx', 'imagetools', 'inspect',
                         repository + ':' + tag, '--raw'])
    try:
        index = json.loads(raw)
    except (TypeError, ValueError) as exc:
        raise ValueError('image index inspection returned invalid JSON') from exc
    require(isinstance(index, dict) and isinstance(index.get('manifests'), list),
            'image index inspection missing manifests')
    platforms = {}
    for manifest in index['manifests']:
        if not isinstance(manifest, dict):
            continue
        platform = manifest.get('platform') or {}
        if platform.get('os') != 'linux':
            continue
        arch = platform.get('architecture')
        if arch not in ('amd64', 'arm64'):
            continue
        digest = manifest.get('digest')
        require(isinstance(digest, str)
                and re.fullmatch(r'sha256:[0-9a-f]{64}', digest) is not None,
                'invalid image platform manifest digest')
        key = 'linux/' + arch
        require(key not in platforms, 'duplicate image platform manifest')
        platforms[key] = digest
    require(set(platforms) == {'linux/amd64', 'linux/arm64'},
            'image index must contain linux/amd64 and linux/arm64')
    return [{'repository': repository, 'platform': platform, 'digest': expected_digest,
             'platformDigest': platforms[platform], 'passed': True}
            for platform in ('linux/amd64', 'linux/arm64')]


def load_profile_reports(directory, validator):
    directory = Path(directory)
    require(directory.is_dir() and not directory.is_symlink(),
            'required profile reports directory missing; dashboard real-server profile harnesses '
            'must produce ' + ', '.join(REQUIRED_PROFILE_REPORTS))
    files = {path.name: path for path in directory.iterdir()}
    require(set(files) == set(REQUIRED_PROFILE_REPORTS)
            and all(path.is_file() and not path.is_symlink() for path in files.values()),
            'profile reports must contain exactly: ' + ', '.join(REQUIRED_PROFILE_REPORTS))
    reports = {}
    for name in REQUIRED_PROFILE_REPORTS:
        data = files[name].read_bytes()
        require(0 < len(data) < 50_000_000, 'profile report is empty or too large: ' + name)
        try:
            json.loads(data)
        except ValueError as exc:
            raise ValueError('profile report is not valid JSON: ' + name) from exc
        reports[name] = data
    return reports


def build(tag, output, profile_reports, provenance, stage=None, validator=None):
    stage = stage or load_module('dashboard_release_stage', 'release-stage.py')
    validator = validator or stage.VALIDATOR
    stage.tag_valid(tag)
    output = Path(output)
    require(not output.exists() or (output.is_dir() and not any(output.iterdir())),
            'output directory must be a new or empty directory')
    with tempfile.TemporaryDirectory(prefix='triple-release-acceptance-') as temporary:
        root = Path(temporary)
        releases = {}
        for repository in validator.REPOSITORIES:
            releases[repository] = stage.snapshot(
                repository, tag, root / ('draft-' + repository.split('/', 1)[1]), draft=True)
        image_rows = []
        for repository in validator.REPOSITORIES:
            release = releases[repository]
            stage.verify_images(release)
            image_rows.extend(verify_image_platforms(
                stage, repository, tag, release['images'][0]['digest']))
        programs = {}
        packaged = {}
        sdk_pins = set()
        kits_pins = set()
        release_sdks = {release['dependencies']['sdk']['version'] for release in releases.values()}
        release_kits = {release['dependencies']['kits']['version'] for release in releases.values()}
        require(len(release_sdks) == 1 and len(release_kits) == 1,
                'release manifests use different SDK or kits pins')
        binaries = root / 'binaries'
        binaries.mkdir()
        for key, repository in validator.PROGRAMS.items():
            directory = root / ('draft-' + repository.split('/', 1)[1])
            payloads = read_program_bytes(directory, repository, tag)
            digest = sha256_bytes(payloads)
            extracted = stage.packaged_hashes(directory, repository, tag)
            require(extracted == {key: digest},
                    'packaged binary hash differs from draft extraction: ' + repository)
            packaged[key] = digest
            binary = binaries / key
            binary.write_bytes(payloads)
            info = go_version_info(stage, binary)
            require(info['vcsRevision'] == releases[repository]['sourceSHA'],
                    'binary VCS revision differs from release source: ' + repository)
            require(info['vcsModified'] is False,
                    'binary was built from a modified source tree: ' + repository)
            sdk_pins.add(info['sdkPin'])
            kits_pins.add(info['kitsPin'])
            programs[key] = {
                'repository': repository,
                'source': releases[repository]['sourceSHA'],
                'binaryVCSRevision': info['vcsRevision'],
                'binaryVCSModified': info['vcsModified'],
                'platform': 'linux/amd64',
                'binarySHA256': digest,
                'sdkPin': info['sdkPin'],
                'kitsPin': info['kitsPin'],
            }
        require(len(sdk_pins) == 1, 'dashboard, CLI and server binaries use different SDK pins')
        require(len(kits_pins) == 1, 'dashboard, CLI and server binaries use different kits pins')
        sdk_pin = sdk_pins.pop()
        kits_pin = kits_pins.pop()
        require(sdk_pin == next(iter(release_sdks)), 'binary SDK pin differs from release manifests')
        require(kits_pin == next(iter(release_kits)), 'binary kits pin differs from release manifests')
        report_bytes = load_profile_reports(profile_reports, validator)
        images = {'passed': True, 'mode': 'registry-digest', 'checks': image_rows}
        report_bytes['images.json'] = (
            json.dumps(images, indent=2, sort_keys=True) + '\n').encode()
        report_files = {name: sha256_bytes(data)
                        for name, data in sorted(report_bytes.items())}
        checks = [{
            'name': profile,
            'status': 'passed',
            'exitCode': 0,
            'report': profile + '.json',
            'reportSHA256': report_files[profile + '.json'],
        } for profile in validator.PROFILES]
        document = {
            'schemaVersion': 1,
            'evidenceKind': 'triple-draft-release',
            'passed': True,
            'publishable': True,
            'tag': tag,
            'sdkPin': sdk_pin,
            'kitsPin': kits_pin,
            'releases': releases,
            'programs': programs,
            'packagedPrograms': packaged,
            'reportFiles': report_files,
            'checks': checks,
            'oidcBrowser': {
                'decision': 'required',
                'status': 'passed',
                'exitCode': 0,
                'report': 'oidc-browser.json',
                'reportSHA256': report_files['oidc-browser.json'],
            },
            'provenance': provenance,
            'harnesses': {
                validator.HARNESS_PATH: sha256_bytes(Path(__file__).read_bytes()),
                validator.VALIDATOR_PATH: sha256_bytes(
                    (Path(__file__).with_name('triple_release_evidence.py')).read_bytes()),
            },
        }
        report_docs = {name: json.loads(data) for name, data in report_bytes.items()}
        validator.validate_evidence(document, report_docs)
        output.mkdir(parents=True, exist_ok=True)
        for name, data in report_bytes.items():
            (output / name).write_bytes(data)
        (output / 'acceptance.json').write_text(
            json.dumps(document, indent=2, sort_keys=True) + '\n', encoding='utf-8')
        return document


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('tag', help='RELEASE.YYYY-MM-DDTHH-MM-SSZ')
    parser.add_argument('--output', required=True, type=Path)
    parser.add_argument('--profile-reports', required=True, type=Path)
    args = parser.parse_args()
    try:
        provenance = {
            'repository': 'openstor/dashboard',
            'workflowPath': '.github/workflows/triple-release-acceptance.yml',
            'runID': int(os.environ['GITHUB_RUN_ID']),
            'runAttempt': int(os.environ['GITHUB_RUN_ATTEMPT']),
            'headSHA': os.environ['GITHUB_SHA'],
            'event': os.environ.get('GITHUB_EVENT_NAME', 'workflow_dispatch'),
            'ref': os.environ.get('GITHUB_REF', 'refs/heads/main'),
        }
        require(provenance['event'] == 'workflow_dispatch'
                and provenance['ref'] == 'refs/heads/main',
                'triple acceptance requires the trusted manual main workflow')
        build(args.tag, args.output, args.profile_reports, provenance)
    except (ValueError, KeyError, TypeError, OSError, subprocess.SubprocessError) as exc:
        print(f'triple release acceptance failed: {exc}', file=sys.stderr)
        return 1
    print('Triple draft acceptance evidence prepared.')
    return 0


if __name__ == '__main__':
    sys.exit(main())
