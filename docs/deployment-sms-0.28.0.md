# KhanehYar PWA 0.28.0 — SMS amount detection and automatic preparation

## User-visible changes

- Bank SMS form fields are prepared automatically one second after the latest text change.
- Transaction amounts are identified separately from account/card numbers, balance, fee, date and time. A hidden balance remains unknown; ambiguous unlabelled numbers require review.
- Each message in a pasted batch remains independent and requires its own explicit save.
- The local-save success notification reads «ثبت شد».

## Deployment scope

PWA-only patch from the exact completed and installed PWA 0.27.0 baseline. API source contract 0.18.0, database revision 0045_family_savings, management 0.4.4, runtime configuration, uploads, identity, encryption keys, dependencies and financial records are retained. No migration, API replacement, management update or Android package change is included.

The package verifier and installer require the pinned published 0.27.0 source/manifest, complete PWA inventory, the matching completed 0.27.0 installation journal, read-only API/schema probes, management inventory, deployment locks and protected backups before replacing files. The installer is idempotent and records a durable journal for same-release recovery.

## Isolated preview

The release's test HTML is a standalone synthetic fixture. It uses in-memory sample data and disables application network requests; it is not the production PWA and has no production login or writes. The exact candidate must be published to an immutable, commit-specific test URL and delivered for computer/real-phone access before the production-install handoff.
