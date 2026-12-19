# Project instructions

Keep the existing React/TypeScript, Persian RTL UI and FastAPI architecture. Preserve unrelated workspace changes and manual sandbox data.

## Efficient work skill (owner request, KY-131)

Load `.claude/skills/khaneyar-efficient-work/SKILL.md` at the start of every project task and follow it: one scoped stage, targeted reads and tests, concise logs, batched independent tool calls, early release preflight, reusable release scripts and lightweight subagents. It complements the feature bank, the primary design skill and KY-024; it never weakens their evidence or delivery requirements.

## Primary design skill (owner decision, KY-034)

For UI/UX design, redesign, visual review, typography, layout, accessibility and interaction work, load `ui-ux-pro-max` first and use it as the primary design workflow. It is installed globally at `C:/Users/383/.agents/skills/ui-ux-pro-max/SKILL.md`; if unavailable on another machine, report the missing skill and follow `docs/design-workflow.md` without silently substituting a different primary designer.

The owner's current brief and accepted product design remain authoritative. Preserve Persian/RTL, Vazirmatn, the approved KY-032 identity and existing semantic tokens, React/TypeScript, custom CSS/components, copy-editor coverage and all functional/data protections. Search results are recommendations; check their platform and version against the actual target. Do not adopt the skill's default HTML/Tailwind stack, React 19 APIs, icon packages or generated palettes merely because they appear in its data. An installation or search does not authorize changing application code, dependencies, business logic or releases.

Other installed design skills are complements: Hallmark for deliberate art direction or its audits, Impeccable for focused critique/polish/hardening, and the selected Emil Kowalski skills for web interaction, mobile PWA behavior, motion, layout stability and edge cases. Load only the subset relevant to the owner's request; they do not replace the primary workflow, reselect an accepted direction or broaden the task. Read `docs/design-workflow.md` for precedence, installation evidence and the supported workflow. Carry this rule into new development worktrees; do not rewrite immutable release sources to copy it.

## Persistent feature and request bank (required)

Include the current feature bank ID in each working chat title (owner request, 2026-12-06), for example `KY-003 — پیشنهادهای آمادهٔ دستیار`. On continuation, keep the title aligned with the active request; do not rename unrelated historical chats.

Before development, fixes, design, growth/marketing work or releases, read `docs/features/README.md`, `docs/features/INDEX.md` and the relevant request/capability detail. Follow `docs/features/WORKFLOW.md`. The shared bank lives in the main checkout: resolve `git rev-parse --path-format=absolute --git-common-dir` and use its parent's `docs/features/`; use that bank from worktrees, preserve this instruction in new worktrees, and do not modify immutable release sources merely to copy instructions. If the main checkout is unavailable, record the need to reconcile the checked-out bank.

Search before adding a request. Register new owner requests with a stable `KY-NNN` ID, exact source/date, expected behavior and acceptance criteria; extend an existing record for repeated requests. Keep ideas, requested work, approved designs and observed capabilities distinct. For growth work use the owner charter in `docs/features/requests/KY-012-growth-charter.md` and verify advertised capabilities against actual release/access evidence.

Before implementation, record the session/worktree, current step and next action in `active_work`; check for overlapping work. Update the record after meaningful progress and before stopping, handing off or exhausting context. Preserve partial work, failed checks and remaining steps; completing a subtask must not close the parent request. Existing session authorization still applies; bank registration does not authorize implementing every queued feature or performing external actions.

Track implementation, verification, publication and confirmed installation separately, with dated evidence and the actual source/release. Main-checkout code and old deployment notes can lag newer worktrees. Do not infer API release from its static health package version, invent historical status, or treat publication as installation. Reference the handled IDs in the final report.

After editing the bank, run `node scripts/feature-bank.mjs render` and `node scripts/feature-bank.mjs check` from the main checkout. Documentation-only bank updates need relevant structure/link checks; application changes still require the existing tests and copy coverage. Keep original request text and provenance; do not copy secrets, unrelated chat content or manual data into the bank.

## Editable application copy

All fixed user-facing application text must remain discoverable in the local copy editor, including empty states, loading, errors, validation, notifications, accessibility labels and display fallbacks. User content, field values stored by forms, route keys, identifiers, comparisons, parser constants and calculation units remain separate from display text.

Read `docs/copy-workbench.md` before changing the copy editor or adding unusual text-rendering paths. Ordinary JSX text and clearly named display labels are extracted automatically from new source files. For an unusual display-only literal/template, use a unique stable `@copy-text` annotation immediately before that literal. Keep its identifier unchanged when editing, moving or translating the text. Do not annotate stored values or internal contracts as display text.

Keep dynamic values and template expressions intact. An editable text slot must remain editable after replacing its wording with English or an empty string. Preserve source metadata used by the copy preview; do not implement unrestricted global string replacement over user data.

For a new feature, run `npm run copy:studio:coverage` and relevant tests. Check that its visible texts appear in the editor, including failure/empty/loading states. When changing extraction, applying source edits or preview picking, run `npm run copy:studio:test` and the relevant browser check. Use `npm run copy:studio` for the editor and `npm run sandbox:refresh` to update the isolated manual app after source text edits.

The copy preview uses in-memory fixture data on port 5701. The manual sandbox uses port 5700 and its own local database. Follow their launchers; avoid the ordinary development server for sandbox checks because its default proxy can target the production backend.

## Official releases and VNC installation

Use `.claude/skills/khaneyar-release/SKILL.md` for releases, server upgrades and installation commands. The owner types the commands in VNC; each complete command must be at most 400 characters. Verify the installed release and work in an isolated release worktree. Report publication separately from confirmed installation.

### Mandatory desktop and mobile test handoff before installation (KY-024)

Before every production installation or upgrade, first give the owner a usable test version of the intended release candidate on both a computer and a real mobile device. Provide the working URLs or files, access/start instructions for both devices, the exact version/build or source commit, and a short change summary before handing over production installation commands. A shared web/PWA preview that works on both devices is sufficient; provide an appropriate test package when the Android package itself is being changed. Automated test results, screenshots or a desktop browser's mobile emulation do not replace this owner-accessible test version. A computer's localhost URL alone is not mobile access.

Keep test data and services isolated from production and preserve existing manual sandbox data. If either device cannot access the test version, report that limitation and the next action; do not mark the installation prerequisite complete or proceed to the production installation handoff. Re-deliver the test version if material changes are made to the candidate. Record desktop/mobile test delivery, any owner feedback, publication and installation separately in the shared feature bank/release handoff; test delivery does not itself authorize installation. Carry this rule into new worktrees and session handoffs without rewriting immutable historical release sources. See `docs/features/requests/KY-024-preinstall-desktop-mobile-test.md`.
