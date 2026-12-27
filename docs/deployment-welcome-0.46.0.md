# KY-015 · Member welcome · 0.46.0

Requires a completed 0.45.0 installation and API source 0.23.0. Updates the web app and the API login response (0.24.0). The API reuses existing registration, approval and successful login records. The optional home guide opens permitted shopping or task pages and creates no items. A first login interrupted after session creation still counts. Includes a guard for early taps with reduced motion.

Management 0.8.0, Android, the gateway, installed dependencies and database revision `0050_weekly_growth` are preserved. The installer builds from the active image offline, checks source hashes and restores the protected backup into a separate database before activation. No migration is run. Expect a short service pause. Keep the protected log and journal. After an interrupted activation, use the same verified installer to resume. A successful run ends with `UPGRADE COMPLETE` and the backup path.

The release includes a standalone HTML preview with fictional data for Chrome on desktop and mobile. Publication and the preview do not confirm server installation.
