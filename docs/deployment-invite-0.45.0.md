# KhanehYar 0.45.0 — KY-015

Only the PWA changes. Requires the completed growth 0.44.0 installation, API source 0.23.0, schema 0050_weekly_growth and management 0.8.0. No migrations, changes to access policies, Android package, new analytics or real invitations. The server installer checks the previous journal, takes deployment locks, pauses services for a protected backup and temporary restore verification, swaps the PWA, then checks service health and public files. On interruption retain backups and logs; resume an activated upgrade only with the same verified installer. Never restore the production database automatically. Existing weekly consent recovery rules still apply.

The KY-024 standalone HTML sample uses local fictional values. Download it on desktop or phone and open in Chrome. No external requests or SMS. Release publication and confirmed server activation are tracked separately.
