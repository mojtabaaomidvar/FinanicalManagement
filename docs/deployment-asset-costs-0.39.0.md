# KhanehYar 0.39.0 · KY-007

This update adds manual expense shares, vehicle service backfill and per-asset totals. The financial ledger retains one transaction for each expense. The API source contract changes from 0.20.0 to 0.21.0. Management web 0.4.5, Android, gateway settings and dependencies are preserved.

Install only over the completed 0.38.1 journal and verified 0047 schema. The installer checks the API source and database, builds offline, stops writers, saves protected backups and rehearses 0048 on a restored temporary database. It checks old data, backfill, schema, forced RLS and application grants within the migration transaction. The live database changes only after rehearsal succeeds. The PWA switch follows migration.

Deliver the isolated KY-024 build to the owner before production commands. Verify the installer checksum and keep the root console open. If activation is interrupted, retain the protected backup, log and journal, then resume with the same verified installer. Never automatically downgrade or restore production. A pre-activation failure requires inspection before retry. Confirm `UPGRADE COMPLETE`, the public version/build, management version and API health separately from publication.
