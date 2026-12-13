"""Use the existing read-only inventory verifier for the installed 0.28.0 package."""
import importlib.util
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
spec = importlib.util.spec_from_file_location('pwa_inventory', ROOT / 'scripts/verify-sms-auto-baseline.py')
inventory = importlib.util.module_from_spec(spec)
spec.loader.exec_module(inventory)
inventory.OUT = ROOT / '.local-test/companion-release'
inventory.BASE_COMMIT = '1aa1d6b3eaaabdeb3447f49073039e3eeb56bb7a'
inventory.MANIFEST_SHA = '3729d0dc5b2701b4183f25a29cbfff9be59943756a01ccd500607a9de5c60ffb'
inventory.RELEASE = 'https://github.com/mojtabaaomidvar/FinanicalManagement/releases/download/v0.28.0/'

if __name__ == '__main__':
    inventory.main('0.28.0')
