"""Publish only the verified 0.35.0 PWA package. Installation runs in the owner's VNC console."""
import importlib.util
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
spec = importlib.util.spec_from_file_location('companion_package', ROOT / 'scripts/package-photos-release.py')
package = importlib.util.module_from_spec(spec)
spec.loader.exec_module(package)
publisher = package.web.module('companion_publish', 'scripts/publish-wallet-compact-release.py')
publisher.common.DIRECTORY = package.OUT
publisher.common.TAG, publisher.common.ASSETS = package.TAG, package.ASSETS
publisher.NOTES = package.NOTES
publisher.TITLE = 'KhanehYar 0.35.0 | Family meal photos and weekly suggestions'

if __name__ == '__main__':
    publisher.main()
