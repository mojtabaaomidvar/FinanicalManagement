# KY-032 — r2 rehearsal diagnostic, version 1

This release contains only the already prepared diagnostic bundle for the failed
KhanehYar 0.21.0-r2 migration rehearsal. The owner explicitly approved public
publication on 2026-12-03 after choosing owner-operated VNC delivery.

- Tag: `kh-ky032-r2-diagnostic-only-v1`.
- Archive: `khaneyar-r2-diagnostic-0.21.0.tgz`, 15,256 bytes.
- Archive SHA-256: `9396c229c55af6cb4479228e7762ad89838e18eecf5d51edf30cf5a810dd9360`.
- Required existing installer: `design-installer-v0.21.0-r2`.
- Expected web baseline: PWA 0.19.0 and management web 0.4.3.
- Expected database baseline: `0042_meal_inventory_links`.

The diagnostic verifies the installed official bundle, protected failed-before-
activation journal, retained backup, running services and exact live source/schema
baseline. It restores the retained dump into a uniquely named temporary database,
replays only the checked migration on that copy and attempts temporary-database
cleanup even after failure. It writes a scrubbed report beneath the protected
backup directory. Error messages, SQL parameters, environment values and user data
are excluded from the report; only bounded classes, SQLSTATE, identifiers and
stack frame locations are reported.

It does not migrate the live database, restart live services, change application
files, remove backups, edit installation journals or resume the installer. If
preflight fails, stop and inspect its bounded reason. If cleanup fails, preserve
the exact temporary database name for targeted follow-up. Do not remove the
failed installation journal or rerun installation to bypass this diagnosis.

The archive was prepared before publication and is preserved byte for byte.
`publicly_published: false` and the verification scope inside its preparation
manifest describe that preparation moment. The public GitHub release and separate
publication evidence establish the later publication; they do not establish any
server execution or successful installation.

Prior validation retained for these exact source bytes: 12 unit tests, five
disposable PostgreSQL checks with successful cluster cleanup, and 12 Linux tests
with zero skips in the pinned offline image. The Linux run used a read-only source
mount and no Docker socket. These checks do not reproduce the retained production
dump or determine the unresolved server rehearsal failure.

Run only from the owner's root VNC console. Download the exact tagged archive to
`/root/ky032r2diag.tgz`, verify the archive SHA-256 above, extract into a new private
directory and run `diagnose-design-installer-r2.py` without arguments. The VNC
handoff measures every complete command at no more than 400 characters. The
owner supplies the scrubbed console result before a verified installation resume
path is prepared. Publication and diagnostic execution are separate from
installation; the parent KY-032 request remains open.
