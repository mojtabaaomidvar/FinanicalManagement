"""Install the photographed receipt fix from the verified 0.52.0 baseline."""
import importlib.util
import sys
from pathlib import Path

sys.dont_write_bytecode = True
spec = importlib.util.spec_from_file_location('receipt_installer', Path(__file__).with_name('upgrade-receipt.py'))
installer = importlib.util.module_from_spec(spec)
spec.loader.exec_module(installer)

installer.VERSION = '0.52.1'
installer.API_CONTRACT = '0.28.1'
installer.BASELINE_VERSION = '0.52.0'
installer.BASELINE_COMMIT = '8e0436e0204d7d6425ccb845adb7d66d19a37c99'
installer.BASELINE_MANIFEST_SHA256 = '2f1763d9c4569dc33975a0c19ea173094cbe2ab6bee5ad343080352298b0dcf1'
installer.BASELINE_REVISION = installer.REVISION
installer.MIGRATION_REQUIRED = False
installer.PREVIOUS_MIGRATION_EXECUTED = False
installer.IMAGE = 'khaneyar-api:v' + installer.VERSION
installer.PREVIOUS_STATE = Path('/var/lib/khaneyar/releases/expense-receipt-0.52.0')
installer.common.STATE = Path('/var/lib/khaneyar/releases/expense-receipt-0.52.1')
installer.common.BACKUPS = Path('/var/backups/khaneyar/expense-receipt-0.52.1')
installer.Installer.software_version = installer.VERSION
installer.Installer.baseline_pwa_version = installer.BASELINE_VERSION
installer.Installer.baseline_revision = installer.BASELINE_REVISION
installer.Installer.staging_suffix = '.expense0521'

if __name__ == '__main__':
    try:
        installer.main()
    except Exception as error:
        print('Expense receipt upgrade stopped: ' + type(error).__name__ + '; inspect the protected log.', flush=True)
        raise SystemExit(1) from None
