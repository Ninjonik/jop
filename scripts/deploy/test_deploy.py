"""Run the deployment script with isolated paths and fake external commands."""
import os
from pathlib import Path
import shutil
import subprocess
import tempfile
import unittest


BASH = shutil.which('bash')


@unittest.skipIf(os.name == 'nt' or not BASH, 'Requires POSIX symlinks and bash')
class DeploymentTests(unittest.TestCase):
    def setUp(self):
        self.temporary = tempfile.TemporaryDirectory(prefix='jop-deploy-qa-')
        self.addCleanup(self.temporary.cleanup)
        self.root = Path(self.temporary.name).resolve()
        for name in ['builds', 'bootstrap/apps/api', 'repo', 'locks', 'old', 'cargo/bin']:
            (self.root / name).mkdir(parents=True, exist_ok=True)
        (self.root / 'bootstrap/apps/api/server.ts').write_text('// fixture')
        (self.root / 'env').write_text('')
        source = Path(__file__).with_name('deploy-jop').read_text()
        base = self.root.as_posix()
        for before, after in [
            ('/var/lib/jop', base), ('/home/services/jop', base + '/repo'),
            ('/run/lock', base + '/locks'), ('/etc/jop.env', base + '/env'),
        ]:
            source = source.replace(before, after)
        prelude = r'''
set -e
ln -s "$TEST_ROOT/old" "$TEST_ROOT/current" 2>/dev/null || true
flock() { :; }
mv() {
  if [[ "$1" == -Tf ]]; then
    python3 -c 'import os,sys; os.replace(sys.argv[1],sys.argv[2])' "$2" "$3"
  else
    command mv "$@"
  fi
}
git() {
  case "$3" in
    fetch) : ;;
    rev-parse) echo test-revision ;;
    archive) tar -c -C "$TEST_ROOT/bootstrap" . ;;
    *) return 9 ;;
  esac
}
npm() {
  echo "npm $*" >> "$TEST_ROOT/events"
  if [[ "$*" == 'run build' && "${TEST_FAIL:-}" == web ]]; then return 1; fi
}
node() {
  echo "node $*" >> "$TEST_ROOT/events"
  if [[ "$*" == scripts/deploy/release-config.mjs ]]; then echo '{}' > desktop-release.json; fi
}
sudo() {
  if [[ "$1" == /usr/local/sbin/jop-desktop-build ]]; then
    echo desktop >> "$TEST_ROOT/events"
    [[ "$(readlink -f "$2")" == "$PWD" && -f "$2/desktop-release.json" ]]
    [[ "$(readlink -f "$TEST_ROOT/current")" == "$(readlink -f "$TEST_ROOT/old")" ]]
    [[ "${TEST_FAIL:-}" != desktop ]]
  elif [[ "$1" == /usr/bin/systemctl && "$2" == restart && "$3" == jop.service ]]; then
    echo restart >> "$TEST_ROOT/events"
    if [[ "${TEST_FAIL:-}" == start && ! -f "$TEST_ROOT/start-failed" ]]; then touch "$TEST_ROOT/start-failed"; return 1; fi
  else
    return 9
  fi
}
curl() { [[ "${TEST_FAIL:-}" != health ]]; }
sleep() { :; }
'''
        self.script = self.root / 'deploy-test.sh'
        self.script.write_text(prelude + '\n' + source, encoding='utf8')

    def run_deploy(self, failure=''):
        return subprocess.run(
            [BASH, str(self.script), 'master'], capture_output=True, text=True,
            env={**os.environ, 'TEST_ROOT': self.root.as_posix(), 'TEST_FAIL': failure},
            timeout=20,
        )

    def events(self):
        path = self.root / 'events'
        return path.read_text().splitlines() if path.exists() else []

    def test_builds_finish_before_single_restart_and_duplicates_skip(self):
        result = self.run_deploy()
        self.assertEqual(result.returncode, 0, result.stderr)
        events = self.events()
        self.assertLess(events.index('desktop'), events.index('npm run build'))
        self.assertLess(events.index('npm run build'), events.index('restart'))
        self.assertLess(events.index('node scripts/deploy/check-public-build.mjs'), events.index('restart'))
        self.assertEqual(events.count('restart'), 1)
        result = self.run_deploy()
        self.assertEqual(result.returncode, 0, result.stderr)
        self.assertIn('already deployed', result.stdout)
        self.assertEqual(self.events(), events)
        import json
        self.assertEqual(json.loads((self.root / 'deployment-status.json').read_text())['state'], 'success')

    def test_build_failures_keep_old_service_running(self):
        for failure in ['desktop', 'web']:
            with self.subTest(failure=failure):
                result = self.run_deploy(failure)
                self.assertNotEqual(result.returncode, 0)
                self.assertNotIn('restart', self.events())
                self.assertFalse((self.root / 'old/.deployment-revision').exists())
                import json
                status = json.loads((self.root / 'deployment-status.json').read_text())
                self.assertEqual(status['state'], 'failed')
                self.assertEqual(status['phase'], 'desktop' if failure == 'desktop' else 'web-build')

    def test_failed_health_check_restores_previous_build(self):
        result = self.run_deploy('health')
        self.assertNotEqual(result.returncode, 0)
        self.assertEqual(self.events().count('restart'), 2)
        self.assertIn('restored the previous build', result.stderr)
        self.assertEqual((self.root / 'current').resolve(), self.root / 'old')

    def test_failed_start_rolls_back_and_same_revision_can_recover(self):
        result = self.run_deploy('start')
        self.assertNotEqual(result.returncode, 0)
        self.assertEqual((self.root / 'current').resolve(), self.root / 'old')
        self.assertEqual(self.events().count('restart'), 2)
        result = self.run_deploy()
        self.assertEqual(result.returncode, 0, result.stderr)
        self.assertEqual((self.root / 'current/.deployment-revision').read_text().strip(), 'test-revision')


if __name__ == '__main__':
    unittest.main()
