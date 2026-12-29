"""Guard dashboard release naming, draft publication and triple acceptance boundaries."""
from pathlib import Path
import re
import unittest


ROOT = Path(__file__).resolve().parents[1]
WORKFLOWS = ROOT / '.github/workflows'
EXPECTED_WORKFLOWS = {
    'go.yml', 'release-checks.yml', 'prepare-release.yml', 'release.yml',
    'publish-release.yml', 'promote-release.yml', 'triple-release-acceptance.yml',
}


def section(text, key, indent=0):
    lines = text.splitlines()
    start = next((index for index, line in enumerate(lines)
                  if re.fullmatch(' ' * indent + re.escape(key) + r':\s*(?:#.*)?', line)), None)
    if start is None:
        return ''
    end = start + 1
    while end < len(lines):
        line = lines[end]
        if line.strip() and not line.lstrip().startswith('#') and len(line) - len(line.lstrip()) <= indent:
            break
        end += 1
    return '\n'.join(lines[start + 1:end])


def mapping_keys(text, indent):
    return re.findall(r'^' + ' ' * indent + r'([A-Za-z_][A-Za-z0-9_-]*):', text, re.MULTILINE)


class DashboardReleaseWorkflowTests(unittest.TestCase):
    def setUp(self):
        self.workflows = {path.name: path.read_text() for path in WORKFLOWS.glob('*.yml')}

    def test_workflow_set_is_minimal_and_complete(self):
        self.assertEqual(set(self.workflows), EXPECTED_WORKFLOWS)

    def test_dashboard_release_uses_ghcr_dashboard_binary_and_timestamp_tags(self):
        release = self.workflows['release.yml']
        self.assertIn("tags: ['RELEASE.*']", release)
        self.assertIn('ghcr.io/openstor/dashboard', release)
        self.assertIn('dashboard-${RELEASE_TAG}-checksums.txt', release)
        self.assertIn('dashboard-linux-amd64', release)
        self.assertIn('dashboard-linux-arm64', release)
        self.assertIn('test "$(docker run --rm "$IMAGE_REF" --version)" = "dashboard $RELEASE_TAG"', release)
        self.assertIn('gh release create "$RELEASE_TAG"', release)
        self.assertIn('--draft', release)
        self.assertIn('--latest=false', release)
        self.assertNotRegex(release, r'--draft=false')
        self.assertIn('group: openstor-dashboard-stable-promotion', release)
        self.assertIn('queue: max', release)

    def test_publication_is_manual_triple_acceptance_only(self):
        publish = self.workflows['publish-release.yml']
        self.assertEqual(mapping_keys(section(publish, 'on'), 2), ['workflow_dispatch'])
        inputs = section(section(section(publish, 'on'), 'workflow_dispatch', 2), 'inputs', 4)
        self.assertEqual(set(mapping_keys(inputs, 6)),
                         {'tag', 'acceptance_run_id', 'attestation_sha256'})
        self.assertIn('RELEASE_ACCEPTANCE_TOKEN', publish)
        self.assertIn('buildscripts/release-stage.py publish', publish)
        self.assertIn('--acceptance-run-id "$ACCEPTANCE_RUN_ID"', publish)
        self.assertIn('--attestation-sha256 "$ATTESTATION_SHA256"', publish)
        self.assertNotIn('CONSOLE_RELEASE_TOKEN', publish)
        self.assertNotIn('openstor-console', publish)

    def test_triple_acceptance_is_hosted_by_dashboard_main_workflow(self):
        acceptance = self.workflows['triple-release-acceptance.yml']
        self.assertEqual(mapping_keys(section(acceptance, 'on'), 2), ['workflow_dispatch'])
        inputs = section(section(section(acceptance, 'on'), 'workflow_dispatch', 2), 'inputs', 4)
        self.assertEqual(mapping_keys(inputs, 6), ['tag'])
        self.assertIn("test \"$GITHUB_REF\" = refs/heads/main", acceptance)
        self.assertIn('buildscripts/triple_release_acceptance.py', acceptance)
        self.assertIn('name: triple-release-acceptance', acceptance)
        self.assertIn('${{ runner.temp }}/triple-release-acceptance/*.json', acceptance)
        self.assertIn('RELEASE_ACCEPTANCE_TOKEN', acceptance)

    def test_no_workflow_retains_deleted_console_release_or_artifact(self):
        for name, text in self.workflows.items():
            with self.subTest(name=name):
                self.assertNotIn('openstor-console', text)
                self.assertNotIn('console-release-acceptance', text)
                self.assertNotIn('console_pair_evidence', text)
                self.assertNotIn('CONSOLE_RELEASE_TOKEN', text)
                self.assertNotIn('--console-address', text)


if __name__ == '__main__':
    unittest.main()
