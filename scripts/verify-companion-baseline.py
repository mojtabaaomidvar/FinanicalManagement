"""Use the existing read-only inventory verifier for the installed 0.33.0 package."""
import importlib.util
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
spec = importlib.util.spec_from_file_location('pwa_inventory', ROOT / 'scripts/verify-sms-auto-baseline.py')
inventory = importlib.util.module_from_spec(spec)
spec.loader.exec_module(inventory)
inventory.OUT = ROOT / '.local-test/companion-release'
inventory.BASE_COMMIT = 'a88a412875a388d33ab7666e1d462a2d06a5d60d'
inventory.MANIFEST_SHA = '93df184502015370e2e84b8162cdaa0eb2fa6a863e9e022f9fd540f4906a98ca'
inventory.RELEASE = 'https://github.com/mojtabaaomidvar/FinanicalManagement/releases/download/v0.33.0/'

if __name__ == '__main__':
    inventory.main('0.33.0')
