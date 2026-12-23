# KY-008 · KhanehYar 0.40.0

PWA only. Requires a completed 0.39.0 asset-costs installation with API 0.21.0, revision `0048_transaction_allocations` and management web 0.4.5. Monthly Jalali transaction selection, member filtering, compact cards and a sticky filtered summary share the existing financial and permission rules.

Verify the versioned installer SHA-256 before running as root. The installer checks the previous journal, pauses services for a protected backup and temporary restore check, switches the verified PWA and checks the live services. No live database migration, image replacement or dependency update. On a post-activation interruption use the same verified installer to resume. Retain the backup and journal. Confirm `UPGRADE COMPLETE` and the live build separately.
