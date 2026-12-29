"""Exercise dashboard release packaging with a fake compiler and clean Git tree."""
import hashlib
import json
import os
from pathlib import Path
import subprocess
import sys
import tempfile
import unittest


ROOT = Path(__file__).resolve().parents[1]
SCRIPT = ROOT / 'buildscripts/build-release.py'
TAG = 'RELEASE.2026-10-13T01-00-00Z'
NAMES = {
    'dashboard-linux-amd64', 'dashboard-linux-arm64',
    'dashboard-darwin-arm64', 'dashboard-windows-amd64.exe',
}
STUB = r'''
import json, os, pathlib, sys
args = sys.argv[1:]
env = {k: os.environ.get(k) for k in ('GOOS', 'GOARCH', 'CGO_ENABLED', 'GO111MODULE', 'GOTOOLCHAIN')}
with open(os.environ['GO_CALLS'], 'a') as stream:
    stream.write(json.dumps(dict(args=args, env=env, cwd=os.getcwd())) + '\n')
if args[0] == 'build':
    if os.environ.get('FAIL_TARGET') == env['GOOS'] + '/' + env['GOARCH']:
        sys.exit(23)
    pathlib.Path(args[args.index('-o') + 1]).write_text(json.dumps(env) + '\n')
    if os.environ.get('MUTATE_SOURCE'):
        pathlib.Path('untracked-during-build').write_text('changed')
else:
    sys.exit('unexpected compiler invocation')
'''


class ReleaseBuildTests(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory()
        self.addCleanup(self.temp.cleanup)
        self.root = Path(self.temp.name).resolve()
        self.source = self.root / 'source'
        self.source.mkdir()
        (self.source / 'go.mod').write_text(
            'module releasefixture\n\ngo 1.27.5\n\nrequire (\n'
            '\tgithub.com/openstor/openstor-kits v1.0.0 // indirect\n'
            '\tgithub.com/openstor/openstor-sdk/v8 v8.0.2-0.20261227005821-16355978ebdf\n)\n'
        )
        (self.source / 'main.go').write_text('package main\nfunc main() {}\n')
        for args in (('init', '-q'), ('config', 'user.email', 'fixture@example.invalid'),
                     ('config', 'user.name', 'Release fixture'), ('add', '.'),
                     ('-c', 'commit.gpgsign=false', 'commit', '-qm', 'fixture')):
            subprocess.run(['git', *args], cwd=self.source, check=True,
                           capture_output=True, text=True)
        self.sha = subprocess.check_output(['git', 'rev-parse', 'HEAD'],
                                           cwd=self.source, text=True).strip()
        self.output = self.root / 'output'
        tools = self.root / 'tools'
        tools.mkdir()
        go = tools / 'go'
        go.write_text('#!/usr/bin/env python3\n' + STUB)
        go.chmod(0o755)
        self.log = self.root / 'go-calls.jsonl'
        self.env = dict(os.environ, PATH=str(tools) + os.pathsep + os.environ['PATH'],
                        GO_CALLS=str(self.log), PYTHONDONTWRITEBYTECODE='1',
                        GOOS='windows', GOARCH='arm64')

    def run_build(self, tag=TAG, output=None, **settings):
        return subprocess.run(
            [sys.executable, str(SCRIPT), tag, '--output', str(output or self.output),
             '--source-dir', str(self.source)],
            env=dict(self.env, **settings), text=True, capture_output=True, timeout=20,
        )

    def calls(self):
        return [json.loads(line) for line in self.log.read_text().splitlines()] if self.log.exists() else []

    def test_four_targets_flags_and_checksums_cover_manifest(self):
        result = self.run_build()
        self.assertEqual(result.returncode, 0, result.stderr)
        checksum = f'dashboard-{TAG}-checksums.txt'
        self.assertEqual({p.name for p in self.output.iterdir()}, NAMES | {checksum, 'release-manifest.json'})
        entries = dict((name, digest) for digest, name in
                       (line.split('  ') for line in (self.output / checksum).read_text().splitlines()))
        self.assertEqual(set(entries), NAMES | {'release-manifest.json'})
        for name, digest in entries.items():
            self.assertEqual(hashlib.sha256((self.output / name).read_bytes()).hexdigest(), digest)
        manifest = json.loads((self.output / 'release-manifest.json').read_text())
        self.assertEqual(manifest, {
            'schema_version': 1, 'tag': TAG, 'source_sha': self.sha,
            'tested_dependencies': {
                'sdk': {'module': 'github.com/openstor/openstor-sdk/v8',
                        'version': 'v8.0.2-0.20261227005821-16355978ebdf',
                        'commit': '16355978ebdf6dc246b4b45ba6206b07b2634b2d'},
                'kits': {'module': 'github.com/openstor/openstor-kits',
                         'version': 'v1.0.0',
                         'commit': '7ea2b7e3d320b0caaed9daa60c69ad4b38cf967f'},
            },
            'images': [],
        })
        calls = self.calls()
        self.assertEqual(len(calls), 4)
        self.assertEqual({(c['env']['GOOS'], c['env']['GOARCH']) for c in calls},
                         {('linux', 'amd64'), ('linux', 'arm64'),
                          ('darwin', 'arm64'), ('windows', 'amd64')})
        for call in calls:
            self.assertEqual(call['cwd'], str(self.source))
            self.assertEqual(call['args'][:3], ['build', '-trimpath', '-ldflags'])
            self.assertIn('-X main.version=' + TAG, call['args'][call['args'].index('-ldflags') + 1])
            self.assertEqual(call['args'][-1], './cmd/dashboard')
            self.assertEqual(call['env']['CGO_ENABLED'], '0')
        self.assertEqual(subprocess.check_output(['git', 'status', '--porcelain'], cwd=self.source), b'')

    def test_invalid_tag_is_rejected_before_compilation_or_output(self):
        result = self.run_build('RELEASE.invalid')
        self.assertNotEqual(result.returncode, 0)
        self.assertEqual(self.calls(), [])
        self.assertFalse(self.output.exists())

    def test_dirty_source_is_rejected_before_compilation(self):
        (self.source / 'untracked').write_text('dirty')
        result = self.run_build()
        self.assertNotEqual(result.returncode, 0)
        self.assertEqual(self.calls(), [])
        self.assertFalse(self.output.exists())

    def test_repository_output_cannot_dirty_later_binary_vcs_metadata(self):
        result = self.run_build(output=self.source / 'dist')
        self.assertNotEqual(result.returncode, 0)
        self.assertEqual(self.calls(), [])
        self.assertFalse((self.source / 'dist').exists())

    def test_existing_assets_are_never_mixed_with_new_binaries(self):
        self.output.mkdir()
        stale = self.output / 'stale'
        stale.write_bytes(b'retained')
        result = self.run_build()
        self.assertNotEqual(result.returncode, 0)
        self.assertEqual(self.calls(), [])
        self.assertEqual(stale.read_bytes(), b'retained')

    def test_failed_compile_does_not_emit_a_complete_inventory(self):
        result = self.run_build(FAIL_TARGET='linux/arm64')
        self.assertNotEqual(result.returncode, 0)
        self.assertFalse((self.output / 'release-manifest.json').exists())
        self.assertFalse((self.output / f'dashboard-{TAG}-checksums.txt').exists())

    def test_changed_source_during_build_does_not_emit_a_complete_inventory(self):
        result = self.run_build(MUTATE_SOURCE='1')
        self.assertNotEqual(result.returncode, 0)
        self.assertFalse((self.output / 'release-manifest.json').exists())
        self.assertFalse((self.output / f'dashboard-{TAG}-checksums.txt').exists())


if __name__ == '__main__':
    unittest.main()
