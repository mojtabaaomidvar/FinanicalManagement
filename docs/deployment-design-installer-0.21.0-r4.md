# KhanehYar 0.21.0 installer r4

R3 stopped before build or migration because it looked for a successful
rehearsal report with one assistant-transcribed timestamp in its filename.
The owner's read-only traceback confirms that precise report-selection guard
failed. R4 accepts a report by its protected, validated contents, independently
of that guessed timestamp.

R4 scans at most 128 standard diagnostic report filenames in the backup bound
to the retained journal. A candidate must be a private, unlinked, root-owned
JSON file. Its exact r2 and notification manifests, successful original live
baseline, MIGRATED result, temporary database cleanup and override cleanup must
all match. Incomplete, malformed and failed reports cannot authorize a new
attempt. Multiple equivalent proven successes are selected deterministically;
the chosen report's exact bytes, path and SHA-256 are retained in the new
protected backup. Missing valid evidence still stops installation.

The r3 lifecycle, canonical locks, original fresh preflight, exact journal
archiving, atomic transition, fresh backups, unique staging suffix and native
resume remain unchanged. The same ordinal overlay is limited to explicit
temporary restore databases. Live schema pins, migration, application logic,
management identity and all official release archives are unchanged. R4 reuses
the actual r3 helper bytes from its publicly verified archive. Inherited stage
progress may retain the label r3; the final completion line identifies r4.

New failures print bounded source/function/line locations without exception
messages, SQL, environment values, private JSON or local variables. This avoids
another diagnostic command when a preflight guard stops the upgrade.

Fresh local and pinned offline Linux tests exercise report selection at a
different timestamp, failed/newer reports, equivalent successes, every evidence
field, invalid pins/baselines, malformed files, file permissions, bounded scans,
failure scrubbing, actual original preflight, interruptions and journal resume.
Docker/systemd transport in flow tests is stubbed. PostgreSQL migration tests
are inherited from the unchanged r3 helper/payload and are not rerun; exact
payload/helper identity and public archive hashes are checked separately.
Production installation is not claimed by these results.

PWA 0.21.0 / management web 0.4.4 and the approved owner preview build
`KY032-v0.21.0-4e2e4a2d84d2` are byte-for-byte unchanged. The existing KY-024
desktop/mobile preview handoff and installation authorization continue to apply.
The same isolated, in-memory HTML previews are included. Open them in
Chrome/Edge on a computer or a JavaScript-capable browser on a real phone.
No new physical-phone/screen-reader acceptance is inferred.

Use the exact r4 download and SHA-256-gated execution commands delivered with
the verified release; each complete VNC command is at most 400 characters.
Keep every old journal, backup and diagnostic report. Success ends with:

`RECOVERY COMPLETE r4: PWA 0.21.0 / management web 0.4.4; API/schema and protected identity verified.`

Send the final console output and protected backup/log paths for installed
verification. Publication is separate from VNC execution and confirmed
installation. No automatic production database restore or downgrade is used.
