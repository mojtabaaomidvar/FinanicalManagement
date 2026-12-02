# KhanehYar 0.21.0 installer revision r2

This is an installer-only revision for the already published PWA 0.21.0 and management web 0.4.4. It does not rebuild or replace the application, management UI, API source, migration, or either previously published release archive. The included desktop/mobile preview HTML files remain byte-for-byte the previously delivered `KY032-v0.21.0-4e2e4a2d84d2` build.

## Change scope

The official notification prerequisite compared its full schema snapshot to the rehearsed PostgreSQL baseline. The owner’s read-only catalog output identified a bounded naming difference in 25 primary-key, check, and unique-index names across five relations. The r2 wrapper leaves both published archives and every original installer class/lifecycle untouched. It uses the helper bytes inside each SHA-256-pinned official archive.

Schema verification keeps the official baseline and target SHA-256 pins unchanged. It first accepts an exact raw match. Only when that differs, it canonicalizes the complete snapshot using the explicit table-and-object-class alias map shipped in `validation.json`, then requires the resulting complete 49-relation/functions/enums/sequences snapshot to match one of the original full official pins. Partial/mixed aliases, unknown names, modified definitions, extra or missing objects, role/grant checks, and the notification-table contract still fail closed. The same guard is applied to rehearsal, migration, baseline checks, and post-activation verification. No schema digest is omitted, weakened, or replaced with an observed server hash.

The r1 Linux release locks and official installer sequence remain in effect, including backups, temporary restore/migration rehearsal, durable journals, service checks, and no automatic production database rollback or downgrade. The installer still requires root and takes the existing canonical locks. Existing application sources, management identity/configuration, encryption keys, uploaded files and production data are preserved by the original installers.

## Validation

See `verification.json` for source-bound evidence. It records adversarial tests, disposable PostgreSQL rehearsal of canonical and observed names, exact original baseline/target digest checks, migration idempotency and member/family RLS isolation, plus the actual isolated Linux lock and installer-flow test results. Linux tests run in the previously pinned image, with network disabled, source and archive inputs mounted read-only, and no Docker socket. The package builder rechecks archive inventories/hashes, original pins, preview bytes, manifest contracts, generated bootstrap syntax, the final archive extraction, VNC command lengths, and the project’s private-material scan.

The test HTML assets contain fictional in-memory data and block production API calls. They are not a server-upgrade simulation. Automated results do not prove access on the owner’s actual phone or human screen-reader acceptance.

## Release and installation state

The revision tag is `design-installer-v0.21.0-r2`; it must remain an official, non-latest installer-only revision. Publication is recorded separately from installation. The server is not represented as upgraded by this package or its tests. Before production commands are handed over, the unchanged exact preview files, build identity, access instructions, and change summary must be delivered again, and the owner must confirm access on both a computer and a real mobile device under KY-024.

After that prerequisite, the owner runs the two checksum-pinned commands from the root VNC console. Each full command is generated and measured in `.local-test/design-installer-r2/install-commands.txt`; each is constrained to no more than 400 characters. The second command starts the installer only if the first download succeeded and its SHA-256 matches. A successful run prints the official `UPGRADE COMPLETE` line, the protected backup/log location, and the r2 recovery completion line. Wait for the owner’s VNC output and independently verify the live versions and API before recording installation as confirmed.
