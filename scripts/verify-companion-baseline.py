"""Use the existing read-only inventory verifier for the installed 0.30.1 package."""
import importlib.util
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
spec = importlib.util.spec_from_file_location('pwa_inventory', ROOT / 'scripts/verify-sms-auto-baseline.py')
inventory = importlib.util.module_from_spec(spec)
spec.loader.exec_module(inventory)
inventory.OUT = ROOT / '.local-test/companion-release'
inventory.BASE_COMMIT = '389eefd33240324c6f32af565e47d7d7eeff727d'
inventory.MANIFEST_SHA = '3245ed0a9d54b23813f5e0a139051a40b2aa6c7320edd921613dd12b6b5563f0'
inventory.RELEASE = 'https://github.com/mojtabaaomidvar/FinanicalManagement/releases/download/v0.30.1/'

if __name__ == '__main__':
    inventory.main('0.30.1')
