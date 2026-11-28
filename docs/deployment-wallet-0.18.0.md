# KhanehYar 0.18.0 — Quick add, wallet improvements and update notes

The bank account card now shows the complete card number automatically, in four
left-to-right groups at 14 px. The number is on the second row opposite the bank
name. The reveal/hide control has been removed from these cards. Account actions
also show the complete number. The account editor keeps its existing controls.

The first row contains the account title and the owner's name in a coloured
badge. Colours use stable member IDs and the existing family colour helper, so
the same member keeps the same badge colour across their accounts, member
filters and the account view in settings. Names remain visible independently of
colour; long names stay within the card and retain the complete title tooltip.
Wallet colours also avoid neighbouring hues within the family, using a bounded
minimum hue separation; the default palette of existing transaction labels is
unchanged.
The existing light/dark palette, bank logos, compact amounts and owner filter
remain in use.

On the narrowest screens the full card number keeps priority; a bank name or
owner name that exceeds its available width uses an ellipsis and retains its
full tooltip. The number itself keeps all sixteen digits and its four groups.

This official PWA-only release upgrades the verified installed `v0.16.1`
source at `2279fa14420d60fbc2a025da79d79a39383190a4`. It also merges the complete
official quick-add `v0.17.0` source at
`c5d07268e1af6bcc74e6edb18949610b63a99c4a`. The floating quick-add menu and its
existing forms are retained, together with the compact continuous release
history introduced in 0.16.1. After an accepted PWA update, a centered dialog
opens automatically with only the current release's notes; dismissing it does
not reopen the dialog on an ordinary reload. The full offline history remains
available separately. The API keeps its
verified 0.14.0 source contract (its health endpoint reports the independent
API package version 0.1.0). The database remains `0042_meal_inventory_links`, and
management service/web/identity remain at their existing 0.4.2 web baseline.
Android and the marketing site have independent lifecycles.

The installer accepts only the pinned complete 0.16.1 PWA inventory, checks the
active API source/dependencies and schema with read-only probes, and verifies
management files and identity. It takes the existing deployment, management web
and privileged-operation locks; pending jobs or an unfinished prior history
installation stop activation. Unknown baselines are preserved for review.

The existing tested PWA-only lifecycle creates a protected verified backup,
stages on the same filesystem and uses a durable journal for interruption and
same-release resume. Version 0.18.0 has separate stage, backup, extracted bundle
and journal paths. Only the PWA is replaced. There are no API image builds,
dependency downloads, service restarts or database migrations. Encryption keys,
financial history, uploads, management credentials/TOTP, runtime settings,
gateway and nginx configuration are preserved. The full recipe corpus is
pinned and checked locally by installer preflight. No production database
restore or downgrade occurs.

Validation results and practical limits are recorded in
`docs/wallet-0.18.0-validation.json` and shipped as `verification.json`.
All 1,013 frontend tests in 273 suites, 147 copy-editor tests, 14 installer
tests and 13 retained installer tests passed. TypeScript, the production build
and coverage of 6,187 editable texts passed. The wallet, quick-add and history
browser checks produced screenshots with no page errors, external requests,
production writes or manual sandbox writes. They include the current-release popup,
exact card ordering
and second-row geometry from 320 to 1440 pixels, distinct owner colours across
filters/settings/themes, empty and English editable bank copy, loading/error
states, private transfer targets and history through the real service worker.
Selected mobile/desktop, dark-theme and history images were visually reviewed.
Seventy-nine public application/management files match the pinned baseline.
Application/browser data is fictional and isolated. Production and the manual
sandbox receive no financial writes. Linux Docker/systemd are explicit doubles
in lifecycle tests; the owner performs actual VPS execution and physical PWA
acceptance. Existing large application chunk warnings remain.

Use the two supplied independently measured root VNC commands: download the
exact `v0.18.0/install.sh` to `/root/wallet018.sh`, then verify its SHA-256 and
execute only on a match. Each complete command is under 300 characters, within
the required 400-character limit. All public assets must be downloaded and
compared after publication, and published assets are never overwritten.

Successful completion prints:

`UPGRADE COMPLETE: Wallet / PWA 0.18.0; API/schema unchanged; management 0.4.2 preserved.`

The next line names revision 0042 and the protected backup/log directory under
`/var/backups/khaneyar/wallet-0.18.0/`.

Publication, awaiting root VNC execution, and installed/verified are separate
states. The source evidence records `installed_on_server: false`. Installation
is confirmed only after successful owner console output and live version,
build, file and health verification agree.
