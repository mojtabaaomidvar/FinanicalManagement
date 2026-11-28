# KhanehYar 0.18.1 / management web 0.4.3

This patch fixes the local release-history metadata in both web outputs. The
PWA and management history include the complete 0.18.0 notes and explicitly
explain that the independently published quick-add 0.17.0 source was merged
into the installed combined 0.18.0 upgrade from 0.16.1. A historical entry does
not claim that 0.17.0 was independently installed.

Known publication dates are recorded from the UTC calendar date of GitHub
`published_at`, retrieved from the repository releases API. The existing
Persian calendar formatter renders those dates without browser-timezone drift.
The offline catalog contains the dates; opening history needs no GitHub request.
PWA 0.3.0 predates the versioned release tags and has no reliable exact
publication timestamp, so its date remains explicitly unknown. No build time,
commit time, installation time or guessed date is substituted for publication.
Current official web builds require a complete, dated entry for their component.

The shared history was rebuilt for management 0.4.3, resolving the missing-notes
message for the active PWA 0.18.0. Application notes remain separate from
technical management notes. Existing source-text identifiers, English/empty
copy editing, compact presentation, update notices and service-worker offline
history remain in use.

The pinned baseline is official `v0.18.0`, source
`dfa2aed398d53a8664703699aaf19879081fce7d`, with manifest SHA-256
`35ba14e1c42df0986acd72fa438d96eb132618a0c4d1233ec0dafed00b18181a`.
The live baseline was checked against 79 public PWA and management assets.
The complete unchanged recipe inventory is pinned during packaging and checked
locally by installer preflight. API source remains the installed 0.14.0
contract; its independently numbered health package still reports 0.1.0.
Database revision remains `0042_meal_inventory_links`.

The installer reuses the reviewed two-web-tree lifecycle. It requires the
completed exact wallet 0.18.0 journal, original API/schema and management source,
and the pinned complete PWA and management web inventories. Existing deployment
and management operation locks are retained. Private configuration, encryption
keys, financial history, uploads, accounts, TOTP identity, gateway, nginx and
management runtime files are preserved. Both web trees receive protected
backups and same-filesystem staging; older management assets stay available
for existing tabs. A durable journal supports interruption and same-release
resume. No API image build, dependency download, service restart, database
migration, restore or downgrade is performed.

Validation: 1,018 frontend tests in 273 suites, 147 copy-editor tests, 6,242
editable texts covered, and 28 installer tests passed. TypeScript and both
production builds passed. Browser checks cover Persian publication dates,
explicit 17/18 merge notes, complete version 18 management notes while 0.18.0
is active, narrow and desktop layouts, loading/error/missing-version states,
the real offline service worker, the current-update dialog, unchanged wallet
behavior, and English/empty/restored copy editing. There are 7 history checks
with 17 screenshots and 23 wallet checks with 20 screenshots. No page errors,
external browser requests or production/manual financial writes occurred.
The PWA 360 px and management 360 px version 18 images were visually reviewed.
Details are shipped as `verification.json`.

Linux Docker/systemd and private identity are explicit local lifecycle doubles
in installer tests. Actual VPS execution and physical installed-PWA acceptance
belong to the owner. Existing large application-chunk warnings remain.

Use the two measured root VNC commands supplied with the package: download the
exact tagged installer to `/root/history0181.sh`, then verify its SHA-256 and
execute only on a match. Each complete command is under 300 characters and the
400-character VNC limit. Published assets are never overwritten; all four public
assets must match their local bytes after publication.

Successful completion prints:

`UPGRADE COMPLETE: release history / PWA 0.18.1 / management 0.4.3`

The following line confirms unchanged API/schema revision and the protected
backup/log directory under `/var/backups/khaneyar/history-dates-0.18.1/`.
Publication, awaiting VNC execution, and installed/live-verified are separate
states. Source evidence keeps `installed_on_server: false`; only actual owner
console completion plus live version/build/file/health checks confirm installation.
