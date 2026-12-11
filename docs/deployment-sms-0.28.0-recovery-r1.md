# KhanehYar PWA 0.28.0 — installer recovery r1

The original 0.28.0 preflight stops before activation because it reads the
completed 0.27.0 receipt using `pwa_sha256` and `management_web_sha256`. The
preceding lifecycle actually records `new_pwa` and `protected.management_web`.
The owner's read-only VNC output confirms the canonical keys, completed phase
and exact 0.27.0 manifest hash. Key presence alone does not prove that live files
match; the recovery compares the complete inventories before proceeding.

This separate `sms-installer-v0.28.0-r1` release reads the canonical receipt and
keeps every existing API/source/schema, file, management, identity, staging,
activation and resume guard. It installs the original PWA 0.28.0 bytes from
application source `1aa1d6b3eaaabdeb3447f49073039e3eeb56bb7a`. It preserves
the original published assets, installer source and previous installation receipt.

An interruption test also found that the old private-backup step can mistake an
existing partial tar/config copy for a complete backup. Before its verified
checkpoint, this wrapper retains such files with random `.retained-*` suffixes
and lets the original backup code recreate them. Database dump validation and
all subsequent activation checks remain in the original lifecycle. There is no
database restore, migration, service restart or Android installation in this
recovery.

## Exact original inputs

- Original archive: `sms-0.28.0.tgz`, SHA-256
  `6cfe53a57494459b7eb0f1801e63b0aaaa4916c3c611ba1aaeeda2ed25adf691`.
- Original manifest SHA-256:
  `3729d0dc5b2701b4183f25a29cbfff9be59943756a01ccd500607a9de5c60ffb`.
- Required completed 0.27.0 manifest SHA-256:
  `4bb66eb1357072c9adb3e80ae84dd87b3f67920c5598b01a114cac1a68337572`.
- Target: PWA 0.28.0; existing API source contract 0.18.0, database revision
  `0045_family_savings` and management web 0.4.4 remain required and unchanged.

## Validation and reproduction

From clean committed recovery source, use the local exact original archive:

```powershell
python -B scripts/check-sms-recovery.py EXACT_LOCAL_sms-0.28.0.tgz
python -B scripts/package-sms-recovery.py EXACT_LOCAL_sms-0.28.0.tgz
python -B scripts/publish-sms-recovery.py --verify-only
```

The check runner uses a local Linux image by immutable image ID, with networking
disabled, a read-only source mount and disposable temporary files. It requires
all 21 regression tests to pass without skips, checks the original archive and
all member hashes, exercises retained-file refusal and binds its report to this
recovery commit. Files, journals, staging, backups, symlinks and lock contention
are real; Docker/systemd/HTTPS/private identity are explicit synthetic doubles.
The regression consumes a receipt emitted by the actual preceding lifecycle,
using that synthetic producer manifest's real digest without editing its receipt.
Production and private financial data are never used by these checks.

The original application's earlier build, TypeScript, copy coverage and SMS
browser evidence remain inherited. This recovery changes only installer/testing/
packaging/documentation files and reuses the exact built archive. They are not
reported as newly rerun frontend or physical-phone tests.

## Test access and owner handoff

The already delivered [PWA 0.28.0 test preview](https://mojtabaaomidvar.github.io/FinanicalManagement/instant-0.28.0-1aa1d6b3eaaa-r2/)
is the same application candidate. Open it with Chrome/Edge on a computer or
Chrome/Safari on a real phone; sample data initializes automatically. Build
`KY037-dev-2f2c6b712149` contains the bank SMS amount correction, automatic
processing after one second and the short save message. The owner previously
confirmed real-phone access to that preview.

The separate [Android test APK 1.3-preview/code 4](https://mojtabaaomidvar.github.io/FinanicalManagement/android-1.3-ky037-924d1bec2403/khanehyar-1.3-preview.apk)
is also already delivered. Download/open it on Android and allow installation
from that browser if prompted. It installs as «خانه‌یار (آزمایشی)» alongside
the real app, uses disposable sample data and needs no real account or SMS
permissions. Wrapper source is `7b53d280cbda59c560a8afd82dd173f108fd74ad`, APK
SHA-256 is `924d1bec2403d5d01e7a2ffe5783c8f70931b9c72178346d48d4b502a49a3760`.
Paste the synthetic bank SMS under transactions/add/bank SMS: withdrawal
8,771,000 rial must become 877,100 toman after one second; each save remains
explicit. Actual APK phone feedback is still pending. Official Android signing,
publication and coordinated production handoff remain separate steps.

The recovery publishes as its own immutable installer tag and does not replace
the latest software release. Every public asset must be independently downloaded
and hash-matched before handoff. Owner-operated VNC commands must each be at most
400 characters and verify the installer hash before execution. Successful
execution prints the existing verified installation result and protected
backup/log path, and finishes with `SMS RECOVERY COMPLETE`. Publication, owner execution and independently
verified installation are recorded separately in the shared KY-037 bank.
