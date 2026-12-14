"""PWA 0.31.0, using the receipt and backup rules of the installed 0.30.1 recovery."""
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
VERSION = compact.VERSION = compact.history.PWA_VERSION = '0.31.0'
compact.BASELINE_VERSION = '0.30.1'
compact.BASELINE_COMMIT = '389eefd33240324c6f32af565e47d7d7eeff727d'
web.BASELINE_MANIFEST = '3245ed0a9d54b23813f5e0a139051a40b2aa6c7320edd921613dd12b6b5563f0'
compact.PREVIOUS_STATE = Path('/var/lib/khaneyar/releases/orbit-0.30.1')
compact.STAGE_SUFFIX = 'kitchen0310'
common.STATE = Path('/var/lib/khaneyar/releases/kitchen-0.31.0')
common.BACKUPS = Path('/var/backups/khaneyar/kitchen-0.31.0')


class Installer(recovery.corrected_installer(web)):
    def preflight(self):
        self.check = 'completed 0.30.1 receipt and verified backup'
        path = compact.PREVIOUS_STATE / 'journal.json'
        locks.no_links(path)
        prior = json.loads(path.read_bytes())
        if prior.get('private_backup_verified') is not True or prior.get('database_migration_executed') is not False:
            raise ValueError('Previous PWA backup or migration status differs')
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
        print('KITCHEN UPGRADE COMPLETE: KhanehYar PWA 0.31.0 / API 0.18.0 / schema 0045 / management 0.4.4', flush=True)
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
