# KhanehYar PWA/API 0.20.0 — KY-002 / KY-031

Release candidate prepared on 2026-11-30; intended publication date: 2026-12-01. This release continues KY-002 and includes the notification behavior requested as KY-031. It does not close the full KY-002 roadmap or claim real-phone/screen-reader acceptance.

## User changes

- Notification cards are shorter, separately distinguishable and labeled by subject; unregistered SMS items remain in the main SMS review flow but are omitted from the notification center and its counter.
- Opening an alert records a minimal occurrence key and timestamp for the authenticated member and family only. Another member's reading state is unaffected. Dismissal, completing the underlying task and paying a bill remain separate.
- The quick-add menu enters upward and exits downward, preserving focus, Escape/Back, rapid reopening and reduced-motion settings.

## Exact upgrade contract

- Required installed baseline: PWA 0.19.0 from `bb05add3f01161fec876dd7f35dd0ac6da0bd9cd`, API source contract 0.14.0, database revision `0042_meal_inventory_links`, management 0.4.3.
- Candidate: PWA 0.20.0 and API source contract 0.15.0, with the additive migration `0043_notification_openings` and target revision `0043_notification_openings`. The API health package's static `version=0.1.0` is not used as the API source version.
- Only API/PWA source and PWA files are replaced. Management 0.4.3, its web/source/identity/runtime settings, site, Android package, encryption/signing settings, financial history and uploads are preserved. Python/frontend dependencies do not change.
- Before live migration, the installer checks exact source/schema/PWA/management baselines, creates a protected backup, restores that dump into a separate temporary database and rehearses only migration 0043 there. It then verifies existing table data and schema are unchanged while applying the additive table, member-scoped forced RLS policy and restricted API grants. No automatic database restore or downgrade is attempted.
- The installer retains a durable journal and same-release resume path, takes the existing deployment and management locks, stages PWA files on the same filesystem and checks API, schema, management identity and activated PWA. Failure after activation leaves services in maintenance for same-package recovery while retaining the backup.

## Validation and limits

Validation evidence, exact source commit, baseline manifest, file hashes and installer lengths are in `validation.json`. Tests use a disposable PostgreSQL cluster and fictional browser fixtures; no production financial writes or manual sandbox data are used. The current portable test HTML demonstrates the notification interface with in-memory fixtures only; API/RLS and migration behavior are tested separately. Its use does not claim owner acceptance on a real phone or screen reader.

## Owner test handoff before installation — KY-024

The self-contained `khaneyar-0.20.0-test.html` file is from the exact release commit and uses fictional data with external connections blocked. On a computer, download and open it in Edge or Chrome. On a real phone, transfer or download the same HTML and open it in a JavaScript-capable browser. If the phone's viewer does not run local HTML, report that limitation and keep VNC installation pending. Review the compact notification cards, per-item unopened emphasis and the add-menu motion. The PWA preview is UI-only; server persistence tests use a disposable PostgreSQL database.

Desktop/mobile delivery, owner feedback, public publication, VNC execution and confirmed installation are tracked separately in the shared feature bank. Publication does not establish installation, and this release does not close all of KY-002.
