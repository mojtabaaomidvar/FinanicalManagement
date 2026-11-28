# KhanehYar 0.17.1 — Quick add and current-release update notes

This PWA-only release combines the 0.17.0 quick-add behavior with a one-time,
automatic, centered update dialog. After an accepted PWA update, the dialog
shows only the installed release's public notes. Dismissing it prevents a
repeat on an ordinary reload. The complete offline application history remains
available separately. Management-specific copy stays out of the PWA, including
the public 0.16.1 entry.

The exact predecessor is the published `v0.16.1` source at
`2279fa14420d60fbc2a025da79d79a39383190a4`, PWA 0.16.1 and management web
0.4.2. The PWA 0.16.1 manifest SHA-256 is
`2c8001fc9773c8efc717e76fd6acd332081c36f1173472112edeb13a3cbb2de8`; the
archive SHA-256 is
`1571260a2139cd92f013ff1f8f00deb72ddc33c981e5e2f35458f924b707110b`.
The API remains 0.14.0 and the database remains
`0042_meal_inventory_links`.

The installer accepts only the completed v0.16.1 journal, its exact PWA
inventory, and the management 0.4.2 service, source, identity and web inventory.
It refuses the earlier v0.16.0 baseline rather than assuming that 0.17.0 was
installed. Only PWA files are activated. API source/dependencies, management
service/web/identity, runtime settings, encryption keys, uploads, financial
history, gateway, nginx, TOTP and database are preserved. No migration,
database restore, dependency download, container change or service restart is
performed. Existing locks, protected backups, same-filesystem staging and the
durable same-release resume journal are retained.

The bootstrap pins the `v0.17.1` tag and archive SHA-256. It rejects unknown
baseline files and retains interrupted staging for review. Success prints:

`UPGRADE COMPLETE: Quick add / PWA 0.17.1 / API 0.14.0 / management 0.4.2 preserved`

It then prints database revision `0042_meal_inventory_links` and the protected
backup/log path under `/var/backups/khaneyar/quick-add-0.17.1/`.

Validation results are recorded in `docs/quick-add-release-validation.json` and
shipped as `verification.json`. Browser and installer checks use isolated
fictional fixtures and explicit local service/network doubles; production and
manual sandbox data are not written. The physical phone and production VNC
installation remain owner acceptance checks. Publication is not proof of
installation; report the release as pending until successful VNC output and
the live versions, checksums and health are verified.
