"""Exercise triple acceptance helpers without network or registry access."""
import importlib.util
import json
from pathlib import Path
import tempfile
import unittest
from unittest.mock import patch


ROOT = Path(__file__).resolve().parents[1]
SPEC = importlib.util.spec_from_file_location(
    'triple_acceptance', ROOT / 'buildscripts/triple_release_acceptance.py')
acceptance = importlib.util.module_from_spec(SPEC)
SPEC.loader.exec_module(acceptance)

TAG = 'RELEASE.2026-12-28T08-34-26Z'
SDK_PIN = 'v8.0.2-0.20261227005821-16355978ebdf'
KITS_PIN = 'v1.0.0'
SHA = 'a' * 40


def version_payload(**overrides):
    value = {
        'Deps': [{'Path': 'github.com/openstor/openstor-sdk/v8', 'Version': SDK_PIN},
                 {'Path': 'github.com/openstor/openstor-kits', 'Version': KITS_PIN}],
        'Settings': [{'Key': 'vcs.revision', 'Value': SHA},
                     {'Key': 'vcs.modified', 'Value': 'false'}],
    }
    value.update(overrides)
    return json.dumps(value)


class HelperTests(unittest.TestCase):
    def test_go_version_info_requires_sdk_pin_and_clean_vcs(self):
        info = acceptance.parse_go_version_info(json.loads(version_payload()))
        self.assertEqual(info, {'sdkPin': SDK_PIN, 'kitsPin': KITS_PIN,
                                'vcsRevision': SHA, 'vcsModified': False})
        for payload in (
            {'Deps': [], 'Settings': [{'Key': 'vcs.revision', 'Value': SHA},
                                      {'Key': 'vcs.modified', 'Value': 'false'}]},
            json.loads(version_payload(Deps=[{'Path': 'github.com/openstor/openstor-sdk/v8',
                                              'Version': SDK_PIN}])),
            json.loads(version_payload(Settings=[{'Key': 'vcs.revision', 'Value': SHA},
                                                 {'Key': 'vcs.modified', 'Value': 'true'}])),
            json.loads(version_payload(Settings=[{'Key': 'vcs.modified', 'Value': 'false'}])),
            [],
        ):
            with self.subTest(payload=payload), self.assertRaises(ValueError):
                acceptance.parse_go_version_info(payload)

    def test_image_platforms_require_both_platform_manifest_digests(self):
        class Stage:
            def __init__(self, index):
                self.index = index

            def command(self, args):
                self.assert_args = args
                return json.dumps(self.index)

        stage = Stage({'manifests': [
            {'platform': {'os': 'linux', 'architecture': 'amd64'}, 'digest': 'sha256:' + '1' * 64},
            {'platform': {'os': 'linux', 'architecture': 'arm64'}, 'digest': 'sha256:' + '2' * 64},
            {'platform': {'os': 'unknown', 'architecture': 'unknown'}, 'digest': 'sha256:' + '3' * 64},
        ]})
        rows = acceptance.verify_image_platforms(stage, 'openstor/dashboard', TAG, 'sha256:' + '4' * 64)
        self.assertEqual([row['platform'] for row in rows], ['linux/amd64', 'linux/arm64'])
        self.assertEqual({row['platformDigest'] for row in rows},
                         {'sha256:' + '1' * 64, 'sha256:' + '2' * 64})
        self.assertEqual({row['digest'] for row in rows}, {'sha256:' + '4' * 64})
        stage.index = {'manifests': [{'platform': {'os': 'linux', 'architecture': 'amd64'},
                                      'digest': 'sha256:' + '1' * 64}]}
        with self.assertRaisesRegex(ValueError, 'linux/amd64 and linux/arm64'):
            acceptance.verify_image_platforms(stage, 'openstor/dashboard', TAG, 'sha256:' + '4' * 64)

    def test_missing_or_extra_profile_report_fails_closed(self):
        with tempfile.TemporaryDirectory() as temporary:
            directory = Path(temporary)
            with self.assertRaisesRegex(ValueError, 'required profile reports directory missing'):
                acceptance.load_profile_reports(directory / 'missing', None)
            with self.assertRaisesRegex(ValueError, 'must contain exactly'):
                acceptance.load_profile_reports(directory, None)
            for name in acceptance.REQUIRED_PROFILE_REPORTS:
                (directory / name).write_text('{}\n')
            self.assertEqual(set(acceptance.load_profile_reports(directory, None)),
                             set(acceptance.REQUIRED_PROFILE_REPORTS))
            (directory / 'extra.json').write_text('{}\n')
            with self.assertRaisesRegex(ValueError, 'must contain exactly'):
                acceptance.load_profile_reports(directory, None)
            (directory / 'extra.json').unlink()
            (directory / 'storage.json').write_text('not json')
            with self.assertRaisesRegex(ValueError, 'valid JSON'):
                acceptance.load_profile_reports(directory, None)


if __name__ == '__main__':
    unittest.main()


class FullBuildTests(unittest.TestCase):
    def test_build_verifies_three_drafts_images_and_profile_reports(self):
        import hashlib
        import importlib.util as loader
        from unittest.mock import patch

        # Reuse the canonical evidence fixture and align its binary hashes with
        # the fake draft bytes used by this test.
        fixture_path = ROOT / 'buildscripts' / 'test_release_triple_evidence.py'
        spec = loader.spec_from_file_location('triple_fixture', fixture_path)
        fixture_module = loader.module_from_spec(spec)
        spec.loader.exec_module(fixture_module)
        binaries = {'dashboard': b'dashboard-binary', 'cli': b'cli-binary', 'server': b'server-binary'}
        fixture_module.HASHES = {key: hashlib.sha256(value).hexdigest()
                                 for key, value in binaries.items()}
        document_fixture, reports = fixture_module.fixture()
        validator = fixture_module.evidence
        stage_spec = loader.spec_from_file_location(
            'acceptance_stage_fixture', ROOT / 'buildscripts' / 'release-stage.py')
        real_stage = loader.module_from_spec(stage_spec)
        stage_spec.loader.exec_module(real_stage)

        class FakeStage:
            VALIDATOR = validator

            def tag_valid(self, tag):
                real_stage.tag_valid(tag)

            def snapshot(self, repository, tag, destination, draft=True):
                self.assert_draft = draft
                destination.mkdir(parents=True, exist_ok=True)
                if repository == 'openstor/dashboard':
                    (destination / 'dashboard-linux-amd64').write_bytes(binaries['dashboard'])
                elif repository == 'openstor/openstor':
                    (destination / 'openstor-linux-amd64').write_bytes(binaries['server'])
                else:
                    import io, tarfile
                    stem = f'openstor-cli-{tag}-linux-amd64'
                    with tarfile.open(destination / (stem + '.tar.gz'), 'w:gz') as data:
                        row = tarfile.TarInfo(stem + '/openstor-cli')
                        row.size, row.mode = len(binaries['cli']), 0o755
                        data.addfile(row, io.BytesIO(binaries['cli']))
                return document_fixture['releases'][repository]

            def verify_images(self, release):
                self.verified.add(release['repository'])

            def packaged_hashes(self, directory, repository, tag):
                payload = acceptance.read_program_bytes(directory, repository, tag)
                key = {'openstor/dashboard': 'dashboard', 'openstor/openstor-cli': 'cli',
                       'openstor/openstor': 'server'}[repository]
                return {key: hashlib.sha256(payload).hexdigest()}

            def command(self, args):
                if args[0] == 'go':
                    key = Path(args[-1]).name
                    repository = {'dashboard': 'openstor/dashboard',
                                  'cli': 'openstor/openstor-cli',
                                  'server': 'openstor/openstor'}[key]
                    return json.dumps({
                        'Deps': [{'Path': 'github.com/openstor/openstor-sdk/v8',
                                  'Version': fixture_module.SDK_PIN},
                                 {'Path': 'github.com/openstor/openstor-kits',
                                  'Version': fixture_module.KITS_PIN}],
                        'Settings': [{'Key': 'vcs.revision',
                                      'Value': fixture_module.SOURCES[repository]},
                                     {'Key': 'vcs.modified', 'Value': 'false'}],
                    })
                if args[0] == 'docker' and '--raw' in args:
                    repository = args[4].split(':', 1)[0]
                    return json.dumps({'manifests': [
                        {'platform': {'os': 'linux', 'architecture': 'amd64'},
                         'digest': 'sha256:' + '1' * 64},
                        {'platform': {'os': 'linux', 'architecture': 'arm64'},
                         'digest': 'sha256:' + '2' * 64},
                    ]})
                if args[0] == 'docker':
                    repository = args[4].split(':', 1)[0]
                    return json.dumps({'digest': fixture_module.DIGESTS[repository]})
                raise AssertionError(args)

        fake = FakeStage()
        fake.verified = set()
        with tempfile.TemporaryDirectory() as temporary:
            root = Path(temporary)
            reports_dir = root / 'profile-reports'
            reports_dir.mkdir()
            for name, report in reports.items():
                if name == 'images.json':
                    continue
                (reports_dir / name).write_text(json.dumps(report, sort_keys=True))
            output = root / 'output'
            provenance = {
                'repository': 'openstor/dashboard',
                'workflowPath': '.github/workflows/triple-release-acceptance.yml',
                'runID': 1, 'runAttempt': 1,
                'headSHA': fixture_module.SOURCES['openstor/dashboard'],
                'event': 'workflow_dispatch', 'ref': 'refs/heads/main',
            }
            result = acceptance.build(TAG, output, reports_dir, provenance,
                                      stage=fake, validator=validator)
            self.assertEqual(result['tag'], TAG)
            self.assertEqual(fake.verified, set(fixture_module.evidence.REPOSITORIES))
            files = {path.name for path in output.iterdir()}
            self.assertEqual(files, {'acceptance.json', 'images.json', 'storage.json',
                                     'settings.json', 'features-version-copy.json', 'native.json',
                                     'relationship-iam.json', 'real-protocol.json',
                                     'oidc-browser.json'})
            report_docs = {path.name: json.loads(path.read_text())
                           for path in output.iterdir() if path.name != 'acceptance.json'}
            saved = json.loads((output / 'acceptance.json').read_text())
            validator.validate_evidence(saved, report_docs)
