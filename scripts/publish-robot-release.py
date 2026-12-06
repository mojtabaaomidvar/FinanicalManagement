"""Publish checked robot/refresh assets through the immutable release publisher."""
import importlib.util
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
spec = importlib.util.spec_from_file_location('robot_publisher', ROOT / 'scripts/publish-wallet-compact-release.py')
release = importlib.util.module_from_spec(spec)
spec.loader.exec_module(release)
release.common.DIRECTORY = ROOT / '.local-test/robot-release'
release.common.TAG = 'v0.23.0'
release.common.ASSETS = ('robot-0.23.0.tgz', 'validation.json', 'install.sh', 'khaneyar-0.23.0-test.html', 'test-build.json', 'verification.json', 'SHA256SUMS')
release.NOTES = ROOT / 'docs/deployment-robot-0.23.0.md'
release.TITLE = 'KhanehYar 0.23.0 — Pull refresh and unframed walking assistant'

if __name__ == '__main__':
    release.main()
