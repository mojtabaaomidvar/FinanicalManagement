"""Publish only the verified 0.36.0 PWA package. Installation runs in the owner's VNC console."""
import importlib.util
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
spec = importlib.util.spec_from_file_location('companion_package', ROOT / 'scripts/package-companion-release.py')
package = importlib.util.module_from_spec(spec)
spec.loader.exec_module(package)
publisher = package.web.module('companion_publish', 'scripts/publish-wallet-compact-release.py')
publisher.common.DIRECTORY = package.OUT
publisher.common.TAG, publisher.common.ASSETS = package.TAG, package.ASSETS
publisher.NOTES = package.NOTES
publisher.TITLE = 'KhanehYar 0.36.0 | Household attention and five-button navigation'

if __name__ == '__main__':
    publisher.main()
