"""Use the existing read-only inventory verifier for the installed 0.30.0 package."""
import importlib.util
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
spec = importlib.util.spec_from_file_location('pwa_inventory', ROOT / 'scripts/verify-sms-auto-baseline.py')
inventory = importlib.util.module_from_spec(spec)
spec.loader.exec_module(inventory)
inventory.OUT = ROOT / '.local-test/companion-release'
inventory.BASE_COMMIT = '76195a22994cfbb6cd90b0c6c3cc9a11a6b3db47'
inventory.MANIFEST_SHA = '9456b4142e6459f5b8a55bc0eddcd5e514beb0875151a1da59720835764aa050'
inventory.RELEASE = 'https://github.com/mojtabaaomidvar/FinanicalManagement/releases/download/v0.30.0/'

if __name__ == '__main__':
    inventory.main('0.30.0')
