# KhanehYar Design System 2.0 — KY-032

## Phase 0: repository audit, completed before implementation

Date: 2026-11-30. Session: `ses_dd2ee5e68ffeJ2bMRWSR07KqPq`.

Base: PWA 0.19.0, `bb05add3f01161fec876dd7f35dd0ac6da0bd9cd`. The main checkout has extensive unrelated, uncommitted changes and is older than the installed source. Work is isolated in `.local-test/ky-032-design-system/source`, branch `codex/ky-032-design-system`. Existing KY-031 changes were snapshotted from its development worktree in local baseline commit `13bfb59`; these pre-existing notification API/opening-journal changes are NOT part of this visual implementation. The concurrent publication worktree is untouched. All comparisons protecting logic use `13bfb59` as the visual baseline.

### Architecture and inventory

- React 18 / TypeScript / Vite 6; FastAPI backend. Domain rules, application use cases, infrastructure repositories, feature models/UI, pages, widgets and shared UI are already separated.
- No Tailwind or other styling framework. `src/main.tsx` imports `src/global.css`, which imports `src/styles/style.css`. Feature/page CSS is imported by its component. Preserve this architecture and existing SVG sprite icons.
- `src/styles/style.css` has shared light/dark tokens, spacing/type ladders, eight category tones and legacy widget styles. Root color/radius/motion definitions and module-specific literal colors need consolidation; do not replace unrelated component CSS wholesale.
- Shared UI: `Card.tsx`, `Form.tsx` (Field, TextInput, AmountInput, Select, Segmented), `Modal.tsx`/`Modal.css`, `AppPage.tsx`/`AppPage.css`, Icon, FitText, currency display, Jalali date picker, Canvas charts, offline and toast states.
- Shell: `src/app/App.tsx`, `router.ts`, `useNavigation.ts`, `useMobileViewport.ts`; visited routes remain mounted, active state/inert and per-page scroll are intentional. `AppPage` owns the one scroll container and shared stationary header. Preserve route state and browser history.
- Navigation: `src/widgets/quick-actions/FloatingNavigation.{tsx,css}`; three destinations plus assistant and quick-add, focus/escape handling, route-aware state, modal hiding and keyboard handling already exist.
- Notifications: feature model derives permitted real notifications; KY-031 provides per-user opening state and existing actions. UI is in `NotificationCenterFeature.tsx`/`NotificationsPage.css`. Presentation ordering and emphasis can change without changing notification rules, backend, journal or API.
- Finance: `features/transaction-list/ui/TransactionListFeature.tsx`, its model and transactionFilters; `widgets/home-summary`, month-expenses, recent-tx, weekly-flow, member-spend, budget-circles; `shared/ui/charts.tsx`; accounts UI/CSS; Transactions, Dashboard, Reports, Budgets, Bills, Market pages. Decimal money, linked fees, exact balances and account permissions are protected.
- Existing transaction view has daily groups and all/month/3m filters. It does NOT have a completed arbitrary-month browser. Preserve this behavior; do not smuggle the separate KY-008 data/filter project into this visual change.
- Household modules: Hub/HomeBillboard/HomeModules/HomeOverview; settings family/member/profile pages; Activities, Children, Pets, Vehicles, Equipment, Inventory, Shopping, Tasks, Documents, Meals, Goals, Calendar. Each has existing controls, permissions, empty/loading/error states and often scoped CSS.
- Separate administration entry: `management.html`, `src/management-main.tsx`, `features/management/management.css` and `dashboard.css`; support has its own entry. Apply common visual tokens while preserving operational information density and all controls.
- PWA: VitePWA injectManifest with `src/sw.ts`, prompt updates, version metadata and existing offline shell/outbox. `index.html` has viewport-fit=cover and a zoom restriction. Theme metadata must match the new light background. Worker caching/sync must remain unchanged.

### Confirmed layout risks from source

1. `.content` max-width 520px, headers/hub 552px across desktop as well as mobile; module containers repeat inline padding. Establish one responsive gutter/content-width contract and use available desktop width with contextual grids.
2. AppPage scroll reservation and floating navigation position use independent spacing sums. Use shared navigation geometry tokens, reserve space in the actual page-scroll owner, account for safe areas and the quick-add control. Do not pad the document body.
3. Fixed navigation lives within a fixed, clipped application shell. Keep transformed ancestors away from its fixed containing block; preserve visualViewport height/top and keyboard/modal rules.
4. Existing cards and notification severity borders are visually rigid. Use tonal surfaces/shadows, keeping input affordances and keyboard focus visible.
5. Shared finance rows place amount under the title and suppress category/account metadata; redesign the presentation as a compact amount-led grid without changing amount/fee calculations.
6. Chart labels are hardcoded 10px; use central chart typography, semantic colors and responsive canvas sizing without changing data or ratios.
7. Light/dark choice, accessibility labels, touch targets, reduced motion, unsupported blur and low-transparency fallback must survive.

## Chosen visual direction

The hero is the household's actual next action or principal financial figure. Mint ambient light, soft translucent surfaces and navy typography establish the family identity; supporting content is quieter and compact. Emerald finance, warm violet family/children, natural pet/inventory tones, blue calendar and restrained technical vehicles share the same surface/type/spacing rules. Glass blur belongs on a small number of floating layers, never every row.

## Implementation and verification plan

1. Foundation: central tokens (including compatibility aliases), shared surface/card/header/status primitives and responsive shell. Typecheck, token/contrast checks and first browser captures before continuing.
2. Notifications: presentation-only stable unread-first order, progressive unread rank independent of category, real existing opening state/actions. Unit/render and browser interaction checks.
3. Finance: compact transaction cards, summary/chart/filter styling and existing monthly controls. Keep data/model/domain files byte-identical; financial integrity/browser tests.
4. Navigation: shared safe-area geometry, contextual content reservation, active state/keyboard/modal/browser-back/standalone checks.
5. Home: billboard, quick access, overview and dashboard composition with actual data/actions.
6. Other modules: scoped adaptive identities and density, all 24 routes and management/support surfaces.
7. QA: TypeScript, application and copy tests/coverage, production and management builds, 10 specified widths, portrait/landscape, light/dark, empty/error/loading, focus/reduced motion/blur fallback, console/network and PWA checks; inspect generated screenshots. Report physical-device and assistive-technology limitations honestly.

## Implementation log

- Phase 0 complete; no application code was changed during audit. Main/user work and concurrent KY-002/KY-031 publication are protected by the isolated baseline.
- Phase 1: central tokens, shared Surface/SectionHeader/StatusBadge, Card integration, form/state rules and responsive shell implemented. Legacy root token/color duplicates removed from the old stylesheet without reconstructing it. TypeScript passed. Eight fresh foundation browser groups (320/360/768/1440 × light/dark) passed; 360 and 1440 light images inspected. A first runner was stopped by an overly short process timeout; the first workbench attempt lacked its root-local node_modules path. Both were corrected without application changes.
- Phase 2: real opening-state based stable unread-first presentation and ranks 1/2/3/rest implemented; date/severity order within each state is retained. No notification arrival timestamp exists, so due dates are not misrepresented as arrival times. Nine focused notification assertions and ten browser groups (320/360/390/768/1440 × light/dark), including actual click/open/return/re-rank, passed. The 360 light capture was inspected.
- Initial full suite: 1029 assertions passed, one suite could not resolve Workbox through the shared dependency junction. Copying the existing notification-worktree dependencies into this isolated worktree fixed resolution; its four logout/cache assertions now pass. No package installation, lockfile or application/cache-rule change was needed. Full final suite still due.
- Phase 3 in progress; finance models, calculations and data contracts remain protected. Phases 4–7 pending. Publication and installation are not authorized by this visual request. No result on a physical device or screen reader is inferred from automation.

### Continuation — 2026-12-01

- Resumed in `ses_dd2458680ffeEwEZSgbJzMlIcd` after the owner requested continuation and a server restart interrupted two pending runners. Existing completed evidence was kept; the interrupted finance runs had no new result, so only those runs were restarted.
- Phase 3: ten finance browser groups (320/360/390/768/1440, light/dark), real filter/search/chart-selection/detail interactions and ten existing financial-integrity browser scenarios passed. A chart selector now exposes its pressed state; no calculation was changed. The first visual run captured budget loading too early; the readiness predicate was tightened for subsequent all-module checks.
- Phase 4: eleven navigation browser groups passed, including ten widths, bottom safe area, minimum navigation targets, last-row clearance, history, active location, keyboard viewport and sheet bounds.
- Full application suite: 117 files / 1036 assertions passed. The protection check confirms no protected logic or contract change from `13bfb59`.
- Phases 5/6: home surfaces, responsive section catalogue, household module identities and shared management/support token integration implemented. Home/module image review, state checks, Copy Studio and production/management build results are still pending; do not treat implementation as acceptance.

### QA and repairs — 2026-12-01

- Copy Studio: 147 tests passed; coverage found 6377 editable UI texts with zero unregistered candidates. PWA production build and separate management build passed. The production bundle's four existing browser/PWA checks passed, including a real service-worker offline reload; no service-worker source was changed.
- Home: the first ten groups covered five widths in both themes. Ten additional groups covered only the five missing widths; together they cover hub and sections at all ten requested widths. Key 360/1440 images were inspected.
- Modules: 20 groups / 440 route-theme-width observations passed after repairs. The original market grid allowed long monetary content to expand its minimum column width; zero-minimum grid columns and wrapping preserve every digit. The first readiness predicate could capture budget loading; the corrected check exposed a genuine overflow in budget cap figures containing a 44px currency control. Budget row figures now wrap within their own grid instead of clipping or changing amounts.
- States: eight groups passed across empty, failed, offline, loading and ordinary-member fixtures; landscape at 844×390 and 1024×768; visible keyboard focus, transaction detail keyboard opening, reduced motion and a forced no-blur layout. An initial offline test incorrectly tried to enter a protected financial route. The runner now checks permitted offline destinations; the application's existing guard was preserved.
- Support: eight groups passed at 320/360/768/1440 in both themes, with navigation and zero page/console errors or external requests. Inspecting dark screenshots found a legacy white refresh button; its surface and chart tracks now use shared tokens. The repaired dark screenshot was inspected.
- Management: 22 isolated demo browser groups, 35 screenshots and zero console errors/external requests passed; 360/1440 dashboard images were inspected. Demo credentials/database remain confined to the test output and are not part of the owner preview.
- Quick add: 19 existing browser groups passed. Current source protection still passes. No backend, model, financial calculation, API contract or database source changed from the pinned baseline.
- The 360 light/dark images for every module were inspected through six contact sheets; representative 1440 children, vehicles, inventory, budgets and finance images were also inspected. This is an inspection of these captured states, not all possible user content.
- The full matrix found four undersized control types (calendar month navigation, detailed shopping add, market refresh and theme choices). They received scoped 44px targets. A targeted recheck exposed a shared header minimum-width override on market refresh; the override was corrected locally. The final targeted check is recorded separately.
- Settings reapplies its fixture profile theme on mount. The screenshot runner now applies and asserts the requested theme after each route settles; final settings/notifications dark evidence is regenerated in the targeted pass, rather than counting earlier mislabeled light captures as dark verification.
- Retained Canvas charts now observe root theme changes and read the updated shared palette. A dedicated browser check verified changed pixels after switching themes on the existing dashboard and reports; chart inputs and financial ratios remain unchanged.
- Known tooling warnings: the production application chunk exceeds Vite's 500kB advisory threshold; the existing vendored QR wrapper produces an esbuild CommonJS-in-ESM warning in the portable compiler. Neither warning is suppressed or represented as a successful device/performance audit. No unrelated bundler architecture or dependency change was introduced to silence them.

### Local owner handoff — 2026-12-01

- Final targeted pass: twenty groups / 100 observations across calendar, shopping, market, settings and notifications passed with zero undersized active controls. A separate twenty-group home pass covered both home routes at all ten widths; hidden/inert layers are excluded from touch measurements and all active targets passed. Corrected dark settings/notification captures were inspected.
- Final PWA/TypeScript build and four real-bundle/PWA groups passed again after the final application changes. No additional package or lockfile change was needed.
- Standalone preview: `KY032-dev-536b7e5d34e5`; source fingerprint `536b7e5d34e55b25356e8d2fa6418de67afa84b183969a7b03bf5b91e859515f`. Two offline-file groups verified five routes plus the real task sheet at 360/1440 with zero page errors/external requests. The copied handoff HTML hash is `451b2e044c36cb21c02d71dcc1a5e39f97a3f8f75c6f88b91b11a60bc9c44f10` (2,970,582 bytes). Source fingerprint and copy hash were checked.
- Owner file in the main checkout: `prototypes/ky-032-design-system/KY032-536b7e5d34e5.html`. It was opened in the in-app browser and the loaded application was observed. Its sample fixture and memory-only storage do not access production or manual data. A transfer instruction is provided for the phone, but physical-phone execution remains unconfirmed.
- Final evidence summary: `.local-test/design-system/evidence-KY032-dev-536b7e5d34e5/verification-summary.json`. An optional attempt to archive raw shell streams failed because the reported runtime stream paths had already disappeared. No test was repeated just to recover logs; completed tool results and the retained JSON/images are the evidence. The failure did not change application source or the preview.
- Awaiting owner review, real-phone and screen-reader checks and any remaining deep-form cases. Keep KY-032 partial/needs-review; do not close it, publish, install or infer installation authorization. Before any later candidate, reconcile the pinned existing KY-031 snapshot with its independent release source.

### Owner scrollbar feedback — 2026-12-01

- Session `ses_dcf533e2fffe4kk0gIMvm1dAc5`: global hidden scrollbars with scrolling retained. Added shared `scrollbars.css`, imported by the application/support and independent management entry; removed the food strip's conflicting `thin` setting. No overflow, touch handling, focus, viewport, model, API or financial behavior changed. The simultaneous chart-accessibility work was preserved.
- New offline preview `KY032-dev-8d25069eb959`; current source fingerprint `8d25069eb9598fb61561e972ff8f20b79015ba15d3e807aba92baff5ba7bfbb2`; copied owner artifact `prototypes/ky-032-design-system/KY032-8d25069eb959.html`, SHA-256 `b023f5edcb85cf864d307ccc0f16dfd5c2eeec01cc5d78237adb296a769a85f4`. Current source and copied artifact hashes were verified after browser checks. The preview builder now accepts an optional output-directory environment variable so parallel handoffs retain separate evidence.
- Evidence in `.local-test/design-system/scrollbar-review/`: 24 route/theme/width observations at 360/1440 in light/dark, 17 interaction/style checks, eight screenshots, zero page errors/external requests. Actual page wheel/PageDown, emulated native touch and real task-sheet scrolling passed. Horizontal RTL wheel was verified with a disposable overflow fixture using the real loaded food-strip selector because the standalone fixture does not provide food-library data; it is not claimed as a real food-library interaction check.
- Initial library probes stopped on missing sample data; the probe was corrected explicitly. A later mid-interaction resize intentionally closed the quick-add menu; starting the short-height modal session at its final viewport resolved the runner issue without app behavior changes. Coverage passed for 6392 texts, management production CSS built, logic protection and whitespace checks passed. Inspected fresh 360 light / 1440 dark sections and 360 dark sheet images. Historical full suites were not rerun solely for this CSS change. Parent KY-032 remains partial/needs-review and awaiting owner/device/assistive-technology review; no publication or installation.

### Chart accessibility continuation — 2026-12-01

- Continued the owner's existing “ادامه بده اگر نیازه” authorization after the conversation limit. Previous inspection had identified unnamed canvases but had not edited them. The old delivered HTML and checksum were verified and preserved.
- Added accessible names and linked offscreen descriptions to donut, bar and line charts. Descriptions retain the same precise values, full category names, periods, series identities and current display unit. No financial/domain/API/data contract changed; form/focus code remained unchanged.
- TypeScript and Copy Studio coverage passed (6,392 editable texts, no unregistered candidates). Existing suite passed: 1,036 tests / 117 files (`sh_230b51f740016cD2tAhlZos5Df`). Four subsequently added focused chart tests passed separately.
- Eleven fresh browser groups passed at 320/360/768/1440 in both themes: actual accessibility-tree names/descriptions; no canvas geometry change; current unit with unchanged transaction fixture data; empty charts; English/empty Copy Studio drafts; details/filter/nested-picker keyboard containment and focus restoration. Sixty recorded observations, nine images, no page/console errors or external requests. Dashboard 360 light, reports 360 dark/1440 light and nested-picker images were inspected.
- Production/PWA build passed; known chunk-size and QR-wrapper warnings remain. Portable file `KY032-dev-2a5ac336a9af` passed two offline groups at 360/1440 across seven routes, chart descriptions and the existing task sheet. Source fingerprint: `2a5ac336a9afaaf2bb522a5ba0bf180e9273c284245830ecd1885f235fbfc60c`; HTML SHA-256: `f09d9dfc523e4e47e2a3a379fea6537d5422df6088b359eb048bdd4ccf8cb3ba` (2,975,807 bytes). Both matched at copy time.
- Main-checkout file: `prototypes/ky-032-design-system/KY032-2a5ac336a9af.html`; evidence: `.local-test/design-system/evidence-KY032-dev-2a5ac336a9af/`; shared-bank report: `reviews/KY-032-2026-12-01-chart-accessibility.md`.
- A parallel scrollbar-hiding session was recorded in the same worktree during handoff. Its files and bank record were preserved. This fingerprint does not attest later parallel changes; those need their own preview/evidence.
- Chart correction complete, awaiting owner visual review and physical-phone/human-screen-reader acceptance. KY-032 remains partial/needs-review. Browser accessibility-tree checks are not an NVDA/VoiceOver test. This session performed no production publication/installation or manual-sandbox refresh.
