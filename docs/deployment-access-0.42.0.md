# KY-137 · 0.41.0 → 0.42.0

One contiguous update: KY-010 expense entry source and monthly behavior analysis, KY-011 feature policy, schedules and messages. API 0.21.0 → 0.22.0, management service and web 0.5.0 → 0.6.0. KY-013 contributes documentation and synthetic tests only. No new telemetry or Android package.

Deliver the offline HTML identified by test-build.json to desktop and phone before installation. It uses sample expenses and in-memory access settings. The server requires a completed 0.41.0 journal, exact installed source, original deployment settings and schema 0048. Use the pinned installer; it builds from installed dependencies, pauses services, backs up private state, and rehearses migration 0049 on a temporary restoration. Existing transactions receive unknown provenance. The live migration verifies existing history before commit.

Retain the protected backup and installation log. Review pre-activation errors before retrying. If activation was interrupted, check the journal and resume only with the same verified installer. Never automatically restore or downgrade production. Verify completion, the journal, live build hashes, API health and feature_notices after installation.
