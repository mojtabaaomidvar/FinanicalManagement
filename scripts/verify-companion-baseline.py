"""Use the existing read-only inventory verifier for the installed 0.31.0 package."""
import importlib.util
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
spec = importlib.util.spec_from_file_location('pwa_inventory', ROOT / 'scripts/verify-sms-auto-baseline.py')
inventory = importlib.util.module_from_spec(spec)
spec.loader.exec_module(inventory)
inventory.OUT = ROOT / '.local-test/companion-release'
inventory.BASE_COMMIT = '9f214d620e511b0b04d1b6e5060c30a10f4ec9d9'
inventory.MANIFEST_SHA = '400462d4792b28cd363257e404d55df09e5d32055b56c85420d07bb35544a52b'
inventory.RELEASE = 'https://github.com/mojtabaaomidvar/FinanicalManagement/releases/download/v0.31.0/'

if __name__ == '__main__':
    inventory.main('0.31.0')
