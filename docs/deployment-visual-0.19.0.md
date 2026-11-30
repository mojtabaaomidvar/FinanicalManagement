# KhanehYar PWA 0.19.0 — KY-002 / KY-025

Release date: 2026-11-30. This release packages the current approved visual work and expense picker. It does not close the full KY-002 roadmap or claim owner acceptance of every remaining visual state.

## User changes

- Neutral, more opaque glass navigation with a distinct boundary, a lower web position and a compact add button. The offline notice stays above the navigation.
- Natural-height sheets with a safe top edge and compact transaction/task forms, preserving existing actions and touch controls.
- Coordinated home cards, access tiles and loading rows, plus refreshed shared pin preferences when returning between Home and Sections.
- Searchable Persian expense choices: the existing 17 parent categories, 103 suggested details, and the family's saved custom categories/details. Selection itself creates no financial record; the existing save use case remains authoritative.

## Exact upgrade scope

The required baseline is PWA `0.18.1`, source `2272538dcd296f74a089aa7193b8e966596924cb`, with published validation manifest SHA-256 `bf18218a8a07759ae5cc037991ab4ad603b323063fb414fadf6d92c73882ee5f` and a completed `history-dates-0.18.1` installation journal.

Only PWA files are replaced. API source/financial contracts remain at the verified `0.14.0` contract, database revision remains `0042_meal_inventory_links`, management remains `0.4.3`, and Android/site files are unchanged. No migrations, dependency installation or service restarts are performed. PWA release notes include the new version; the separately installed management web bundle is preserved, so its baked-in history is not refreshed in this PWA-only release.

The installer verifies incoming files, API source/schema and the installed baseline, takes the existing deployment/management locks, retains a protected PWA backup, stages on the same filesystem, and records a durable journal. An interrupted activation or health check resumes using the same verified installer. It does not restore or downgrade a production database. Management identity, private configuration, uploads and runtime files are preserved.

## Validation and limits

The release's machine-readable results and counts are in [visual-0.19.0-validation.json](visual-0.19.0-validation.json), also shipped as `verification.json` inside the archive. Validation uses isolated fixture servers and disposable installer files; no manual sandbox or production financial writes are required. Installer lifecycle checks explicitly double Docker/systemd and private-identity probes; owner VNC execution and live verification remain necessary.

All 1,023 frontend tests in 275 suites, 147 copy-editor tests and 16 installer tests passed. Copy coverage includes 6,359 fixed display texts. TypeScript, the PWA build and the verification-only management build passed. The 146 isolated browser checks include 42 visual, 19 quick-add, 15 navigation, 10 financial, 22 wallet-integrity, 23 wallet-access, seven history, four production-bundle and four standalone-file checks, with 233 screenshots across the suites that capture images. No browser page errors or external runtime requests were recorded. All 338 installed baseline PWA/management public files were freshly downloaded and matched the pinned manifest.

Prepublication test failures are retained in the validation report: historical-response route cleanup, old masked-card and calendar accessibility expectations, existing sample income rows, and an intermittent assertion reading a hidden retained page. Test expectations and scopes were corrected, then complete affected suites passed; application behavior was not changed to satisfy these old test assumptions. A timed-out baseline manifest fetch used the retained exact bytes only after verifying the published SHA-256; the live files were then freshly checked. Selected desktop/mobile-width sheets and dark-theme home images were visually inspected.

Visual checks cover 320/360/390/768/1440 widths and both themes, expense search, save/error paths, keyboard focus, sheet/keyboard geometry, quick add and navigation. Real phone interaction and hardware screen-reader acceptance are not claimed. The existing Vite large-chunk warning is recorded rather than hidden.

## Owner test delivery before installation — KY-024

Release asset `khaneyar-0.19.0-test.html` is the self-contained test application from the same tagged application source. Its exact source commit, build time, byte count and SHA-256 are in `test-build.json`; the HTML also embeds the source commit in metadata. It uses disposable sample data, disables external connections by CSP, and has no source-writing server. Sample edits reset when the file reloads.

On the computer, download the HTML asset and open it in Edge or Chrome. On an Android phone, download the same asset and open the downloaded HTML with Chrome or another browser that runs local HTML. This is a file handoff usable without the computer's localhost or access to production data; it is not a claim that the owner has already tested a real phone. If the phone's file viewer does not run the application, keep installation pending and arrange browser access first.

The publication handoff must give this file and instructions before production commands. The owner should review the bottom navigation, open an expense/task form, and search for an expense detail. Test delivery, owner feedback, publication, VNC execution and confirmed installation are separate evidence states in the shared feature bank.

## Publication and VNC handoff

The exact immutable tag is `v0.19.0`. Assets are `visual-0.19.0.tgz`, `validation.json`, `install.sh`, `khaneyar-0.19.0-test.html`, `test-build.json` and `SHA256SUMS`. Source is committed and pushed before creating the public official release. Every public asset must be downloaded and compared with its local SHA-256; existing different assets/tags are never overwritten.

The packaging script generates two independently executable VNC commands, measures each against the 400-character limit, and pins both the installer and archive hashes. The owner enters them in the root VNC console. Successful completion prints `UPGRADE COMPLETE: KhanehYar PWA 0.19.0; KY-002/KY-025; API/schema and management preserved.` and the protected backup/log path.

Publication is not installation. Installation is confirmed only after owner console evidence and fresh public PWA build/hash and API/management health verification. See the shared `docs/features/` bank in the main checkout for the ongoing handoff.
