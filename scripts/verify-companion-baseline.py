"""Use the existing read-only inventory verifier for the installed 0.29.0 package."""
import importlib.util
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
spec = importlib.util.spec_from_file_location('pwa_inventory', ROOT / 'scripts/verify-sms-auto-baseline.py')
inventory = importlib.util.module_from_spec(spec)
spec.loader.exec_module(inventory)
inventory.OUT = ROOT / '.local-test/companion-release'
inventory.BASE_COMMIT = '33f44eaa43810a644e8b8a7e6b82cb4719b60cd5'
inventory.MANIFEST_SHA = '4e993b7ee9695c5b688967a046ea79b73c5060fe8715e9e5db33466df8ed1af1'
inventory.RELEASE = 'https://github.com/mojtabaaomidvar/FinanicalManagement/releases/download/v0.29.0/'

if __name__ == '__main__':
    inventory.main('0.29.0')
