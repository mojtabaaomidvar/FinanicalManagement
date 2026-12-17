"""PWA 0.36.1, using the receipt and backup rules of the installed 0.36.0 recovery."""
import hashlib
import importlib.util
import json
import os
from pathlib import Path
import shutil
import sys
from urllib.request import Request, urlopen

sys.dont_write_bytecode = True
HERE = Path(__file__).resolve().parent
spec = importlib.util.spec_from_file_location('companion_lifecycle', HERE / 'resume-sms-0.28.0-r1.py')
recovery = importlib.util.module_from_spec(spec)
spec.loader.exec_module(recovery)
web = recovery.load('companion_web', HERE, 'upgrade-sms-auto.py')
compact, common, locks = web.compact, web.common, web.locks
VERSION = compact.VERSION = compact.history.PWA_VERSION = '0.36.1'
compact.BASELINE_VERSION = '0.36.0'
compact.BASELINE_COMMIT = '2cf4f99761b51362fb0c21eaff46e59820e86dbe'
web.API_CONTRACT = '0.19.0'
web.BASELINE_MANIFEST = '02f1a641435d4ca367d2eaa54741db976df10b45421fb9480f4b8b44d42fbd1e'
compact.PREVIOUS_STATE = Path('/var/lib/khaneyar/releases/attention-0.36.0')
compact.STAGE_SUFFIX = 'login0361'
common.STATE = Path('/var/lib/khaneyar/releases/login-update-0.36.1')
common.BACKUPS = Path('/var/backups/khaneyar/login-update-0.36.1')


class Installer(recovery.corrected_installer(web)):
    def preflight(self):
        self.check = 'completed PWA 0.36.0 receipt'
        receipt = compact.PREVIOUS_STATE / 'journal.json'
        locks.no_links(receipt)
        prior = json.loads(receipt.read_bytes())
        if (prior.get('phase') != 'completed' or prior.get('private_backup_verified') is not True
                or prior.get('database_migration_executed') is not False
                or prior.get('new_pwa') != self.manifest['baseline_pwa_sha256']):
            raise ValueError('Verified 0.36.0 PWA backup required')
        super().preflight()

    def probe(self):
        super().probe()
        self.check = 'public companion assets and API health'
        origin = 'https://pwa.khaanehyar.ir/'
        base = 'companion/v1.0-rc1/'
        for name in ('asset-inventory.json', 'ActivityDefinitions/reference_core_r04.json',
                     'ActivityDefinitions/reference_mvp_r05.json', 'ActivityDefinitions/reference_expansion_r05.json',
                     'Character/Export/companion_master_reference_mvp.glb', 'Animations/ReferenceCoreR04/animations.glb'):
            request = Request(origin + base + name, headers={'Cache-Control': 'no-cache'})
            with urlopen(request, timeout=60) as response:
                if hashlib.sha256(response.read()).hexdigest() != self.hashes('pwa')[base + name]:
                    raise ValueError('Public companion file differs: ' + name)
        with urlopen('https://api.khaanehyar.ir/api/v1/healthz', timeout=20) as response:
            health = json.load(response)
        if (health.get('status'), health.get('feature_controls'), health.get('ai_controls')) != ('ok', 'v1', 'v1'):
            raise ValueError('API health differs')

    def apply(self):
        # Enter the shared lifecycle directly so only this release reports completion.
        compact.Installer.apply(self)
        print('LOGIN UPDATE COMPLETE: KhanehYar PWA 0.36.1 / API 0.19.0 / schema 0047 / management 0.4.4', flush=True)
        print('Protected backup/log: ' + str(self.backup), flush=True)


def main():
    if os.geteuid() or len(sys.argv) != 2:
        raise SystemExit('Run the verified PWA installer as root in VNC')
    os.umask(0o077)
    for name in ('docker', 'systemctl'):
        if not shutil.which(name):
            raise ValueError('Required tool missing: ' + name)
    path = Path(sys.argv[1])
    locks.no_links(path)
    with locks.acquire_locks():
        Installer(path.resolve(strict=True)).apply()


if __name__ == '__main__':
    try:
        main()
    except Exception as error:
        print('Companion upgrade stopped: ' + type(error).__name__ + '. Preserve protected backups/logs.', file=sys.stderr)
        raise SystemExit(1) from None
