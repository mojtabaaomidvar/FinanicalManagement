"""Install the expense receipt entry update from the verified 0.51.0 baseline."""
import importlib.util
import sys
from pathlib import Path

sys.dont_write_bytecode = True
spec = importlib.util.spec_from_file_location('receipt_installer', Path(__file__).with_name('upgrade-receipt.py'))
installer = importlib.util.module_from_spec(spec)
spec.loader.exec_module(installer)

installer.VERSION = '0.52.0'
installer.API_CONTRACT = '0.28.0'
installer.BASELINE_VERSION = '0.51.0'
installer.BASELINE_COMMIT = 'ea77e35f06cc4d5c6094f78d150495000e39db1c'
installer.BASELINE_MANIFEST_SHA256 = '9419b36e58806b416f56916fd77fac997f11c949f56148667a407cc426b60ad9'
installer.BASELINE_REVISION = installer.REVISION
installer.MIGRATION_REQUIRED = False
installer.PREVIOUS_MIGRATION_EXECUTED = True
installer.IMAGE = 'khaneyar-api:v' + installer.VERSION
installer.PREVIOUS_STATE = Path('/var/lib/khaneyar/releases/receipt-0.51.0')
installer.common.STATE = Path('/var/lib/khaneyar/releases/expense-receipt-0.52.0')
installer.common.BACKUPS = Path('/var/backups/khaneyar/expense-receipt-0.52.0')
installer.Installer.software_version = installer.VERSION
installer.Installer.baseline_pwa_version = installer.BASELINE_VERSION
installer.Installer.baseline_revision = installer.BASELINE_REVISION
installer.Installer.staging_suffix = '.expense0520'

if __name__ == '__main__':
    try:
        installer.main()
    except Exception as error:
        print('Expense receipt upgrade stopped: ' + type(error).__name__ + '; inspect the protected log.', flush=True)
        raise SystemExit(1) from None
