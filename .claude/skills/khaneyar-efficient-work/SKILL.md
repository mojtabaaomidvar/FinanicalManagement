---
name: khaneyar-efficient-work
description: >
  Use for every KhanehYar task — development, UI fixes, design, verification,
  releases and handoffs — to keep token use and wall-clock time low without
  weakening evidence. Triggers include starting or continuing any project
  request, running tests/checks, preparing a release or KY-024 preview, or when
  the owner asks to work faster or use fewer tokens. Complements, never replaces,
  the feature-bank workflow, the primary design skill and KY-024.
---

# Efficient work in KhanehYar

Goal: finish the same verified result with smaller context, fewer sequential
steps and shorter logs. Never trade away correctness, copy coverage, feature-bank
records or the KY-024 desktop/mobile test preview.

## 1. Scope in stages

- One request ID and one deliverable per stage. Do not mix unrelated cleanup,
  refactors or dependency updates into a UI fix.
- Read only the bank record, relevant source files and the specific tests that
  cover the change. Search first with `rg`/`glob`, then read targeted ranges.
- Record `active_work` before editing and update it after meaningful progress.

## 2. Context hygiene

- Batch independent reads/searches in one tool turn; avoid one-file-per-turn
  polling.
- Never dump whole lockfiles, large fixtures, `git diff` of unrelated dirty
  trees, or full test logs. Print summaries, counts and failures only.
- On Windows PowerShell, read Persian UTF-8 files with the `read` tool or
  `python -X utf8`; `Get-Content` without encoding produces mojibake.
- Prefer `read`/`edit`/`write` tools over shell heredocs for source edits.
- Keep commands single-purpose; do not chain with noisy separators.

## 3. Verification ladder (cheapest first)

1. Targeted unit tests for touched modules.
2. `npx tsc -b` (or the narrow project build) and `npm run copy:studio:coverage`
   when user-facing text changes.
3. Targeted browser checks against the isolated in-memory workbench
   (`scripts/check-bottom-navigation.mjs`, `scripts/check-design-system.mjs` with
   `DS_PHASE=navigation`, etc.) with small output.
4. Full build/suite and copy tests once before a release candidate, not after
   every edit.

- Do not rerun a passing suite just to confirm; rerun only what a later edit
  could affect.
- Known local limits: DB-backed backend pytest needs PostgreSQL on
  `localhost:5432`; for the junction/vitest resolution issue use the release
  vitest config or targeted config. Record blockers once instead of retrying.

## 4. Release and preview automation

- Reuse the latest release scripts (`package-sections-release.py`,
  `publish-sections-release.py`, `build-sections-release-test.mjs`,
  `check-sections-release-test.mjs`, `upgrade-sections.py`) instead of rewriting
  glue by hand.
- Preflight early: version files, copy coverage, required evidence, public
  preview metadata and hashes.
- Treat published release outputs (`published.json` and its assets/tag) as
  immutable; build the next candidate in a fresh release worktree.
- Publication and installation are separate. Before any production install,
  deliver a working KY-024 preview usable on desktop and a real phone, with
  version/build/source commit, URLs and a short change summary.

## 5. Subagents and handoffs

- Use subagents only for bounded read-only exploration or an independent check;
  give exact paths, the question and the required output format.
- Ask for a short summary with file paths and line evidence, not file contents.
- When stopping or approaching context limits, save progress in the feature
  bank (`active_work`: session, directory, branch, source commit, step,
  next_action, evidence) and keep the final report short with handled IDs.

## Checklist

- [ ] Bank ID + `active_work` recorded; scope is one stage.
- [ ] Targeted reads and batched independent tool calls.
- [ ] Targeted tests/checks first; full suite only once before release.
- [ ] Copy coverage updated when visible text changes.
- [ ] Bank rendered/checked; evidence recorded separately from publication and
      installation.
- [ ] Short final report: what changed, checks run, remaining next step.
