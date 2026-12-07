# KY-004 — اجرای طرح مصوب

Owner authorization: 2026-12-07, «خب برو برا پیاده سازی انتشار و نصب» after design eb68842.
Shared status and release evidence: main checkout docs/features/reviews/KY-004-2026-12-07-implementation.md.
Preserve React18/custom CSS/Persian RTL, personal goals, financial ledger and all existing manual data.

## Work sequence

1. Add ownership discriminator, savings tables, mandatory RLS and operation-scoped DB financial guards.
2. Implement services/routes and protected member exit; project family-wallet references by current ACL.
3. Verify real restricted-role PostgreSQL integration, receipt/replay/concurrency and old financial workflows.
4. Add goals-page family section, family-wallet payment use of existing transaction form, exact money and scoped state.
5. Run TypeScript/unit/build/copy coverage and isolated desktop/mobile browser checks.
6. Build owner-accessible exact candidate for computer and real phone; record delivery and any limitations.
7. Publish/install only after KY-024 handoff, following existing release/backup/VNC workflow; verify installed source/assets/schema independently.

## Current state

2026-12-07: implementation and existing-form UI integrated. Production build/TypeScript and1090 client tests passed;150 Copy Studio tests passed. Real restricted PostgreSQL regression:174passed (Temp/opencode/ky026-tests-bme48h_s). Two additional edge cases fixed: same-person double-selected transfers excluded;unused selected accounts can be deleted without changing money. Final savings DB suite33passed (Temp/opencode/ky026-tests-huz8adxt). Four isolated browser flows passed; evidence .local-test/family-savings/result.json. In-app browser was unattached;the existing Playwright/fixture workflow was used. No manual or production migrations.

Next: commit reviewed implementation,create isolated release worktree from verified0.24.0 source6e268df,prepare0.25.0 candidate and exact desktop/phone test link,complete source-bound release/migration/install verification. No candidate delivery, publication or installation yet. Use the main checkout's release skill;the skill is not checked into this historical design worktree.
Do not run sandbox/production migrations for development. Use disposable PostgreSQL runner.
Do not call paid inference or collect user conversations. No duplicate money ledger or manually entered progress.
