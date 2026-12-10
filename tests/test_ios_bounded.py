import pathlib, subprocess, sys, unittest
HELPER = pathlib.Path(__file__).parents[1] / 'scripts/ios/run-bounded.py'
class BoundedNativeCommandTests(unittest.TestCase):
    def run_command(self, seconds, code):
        return subprocess.run([sys.executable, str(HELPER), '--seconds', str(seconds), '--', sys.executable, '-c', code], capture_output=True, text=True)
    def test_preserves_success_and_failure(self):
        self.assertEqual(self.run_command(2, 'raise SystemExit(0)').returncode, 0)
        self.assertEqual(self.run_command(2, 'raise SystemExit(7)').returncode, 7)
    def test_timeout_blocks_signing(self):
        result = self.run_command(0.2, 'import time; time.sleep(5)')
        self.assertEqual(result.returncode, 124)
        self.assertIn('signing is blocked', result.stderr)
