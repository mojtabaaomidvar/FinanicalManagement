# KY-009 · PWA 0.41.0 and management web 0.5.0

Upgrade from completed PWA 0.40.0 with management 0.4.5. The public app and management panel share twelve domain labels, scoped offline filtering and optional domain links. Both new entries use `settings`. Earlier entries are unchanged. Owner drafts can be reviewed with `scripts/release-domains.mjs` in the source repository. Downloads do not modify the installed histories.

Deliver the standalone HTML preview identified by `test-build.json` to desktop and phone before installation. It contains the two new notes and in-memory samples. Distribution and installation are tracked separately.

Use the checksum-pinned installer for this tag. The installer requires the previous journal and matching API source contract 0.21.0 and database revision 0048_transaction_allocations. No migration or API rebuild. Management and API pause while the protected backup and temporary restore are verified. The two web trees are staged and verified separately. Management assets from existing tabs are retained. If interrupted during activation, rerun the identical verified installer. Keep the protected log and backup; do not restore the database automatically. Confirm UPGRADE COMPLETE, compare both public version files and check API health.
