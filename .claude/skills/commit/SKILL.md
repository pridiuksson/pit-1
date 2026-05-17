---
name: commit
description: "Structured commits following conventional commit conventions. Local mode: autonomous 3-step flow (gather → quick checks → plan & execute). CI mode: autonomous — no prompts, commits with 🤖 prefix, structured output for PR comments."
allowed-tools:
  - Bash
  - Read
  - Grep
  - Glob
argument-hint: "[ci]"
---

# Structured Commits

Create well-scoped, readable commits from the current changes. Groups files by independent intent, applies conventional commit conventions.

**Dual mode**: local (autonomous, 3-step) and CI (autonomous, no prompts). CI mode activates when `$ARGUMENTS` contains `ci` **or** env `CI=true`.

---

## Commit Format

Conventional commits with mandatory type:

```
<type>: <imperative description>
```

**Types:**

| Type | Meaning |
|------|---------|
| `feat` | New feature or behavior |
| `fix` | Bug fix |
| `refactor` | Behavior-preserving restructure |
| `test` | Test files only |
| `docs` | Knowledge/*.md, README, CLAUDE.md |
| `chore` | Config, deps, CI, skills |
| `style` | Formatting only, no logic change |

**Prefix by mode:**

| Mode | Prefix | Example |
|------|--------|---------|
| Local | (none) | `fix: resolve off-by-one in pass rate threshold` |
| CI | `🤖` | `🤖 fix: handle missing reference in extraction` |

---

## Commit Message Rules

1. **Imperative mood**: "add churn risk column" not "added churn risk column"
2. **Why, not what**: "fix pass rate for low-volume orgs (threshold was off-by-one)" not "change pass rate calculation"
3. **No attribution**: Never add co-author, "Generated with Claude", or "Co-Authored-By" lines
4. **Subject under 72 chars**, body wrapped at 72 chars. Body is required for non-trivial changes — the CI review agent reads commit messages as author intent context; a bare subject line leaves it without rationale.

---

## Commit Splitting Rules

Split by **independent intent**, not rigidly by file type. Coupled changes stay together:

| Scenario | Split? | Rationale |
|----------|--------|-----------|
| New feature + its test | **No** | Bisectable; test proves the feature works |
| New feature + unrelated bug fix | **Yes** | Independent intents, independent revert risk |
| Refactor + docs update for that refactor | **No** | Doc describes what the refactor does |
| Refactor + unrelated docs fix | **Yes** | Independent intents |
| Multiple findings fixed by autofix | **Per-finding** if files don't overlap; **batch** if same file | Nightly PR stays readable |
| Test-only change (new test, fix test) | **Yes** — separate from production | Review and CI test step run independently |
| Knowledge doc sync | **Yes** — separate from code | Autofix can safely apply without verification |

**Coupling rule**: If two changes must be reverted together, they must be committed together.

---

## Changed Files Context

!`git status --short 2>/dev/null`
!`git diff HEAD 2>/dev/null; git diff --cached 2>/dev/null`

---

# Local Mode (default)

Autonomous 3-step flow. Plans and executes without confirmation.

## Step 1: Gather Changes

1. **Review conversation context** — what was done in this session (primary source for intent and why)
2. **Read git output above** — what's actually on disk (source of truth for what gets committed)
3. **Reconcile** — if conversation mentions changes that `git status` doesn't show, files may be unsaved. Ask user to save before proceeding.

If no changes found → report "Nothing to commit" and stop.

## Step 2: Quick Checks (local only)

Fast quality gate. Catches type errors, lint violations, and stale lock files before they reach CI. **Skipped in CI mode** — CI already runs these before the commit skill.

### Blocking: Dependency Sync Check

If `package.json` was modified (check `git diff HEAD` or `git diff --cached`), verify the lock file is in sync:

```bash
set +e
NPM_OUTPUT=$(npm ci --dry-run 2>&1)
NPM_EXIT=$?
set -e

if [ $NPM_EXIT -ne 0 ]; then
  echo "❌ Lock file out of sync with package.json (exit code $NPM_EXIT)"
  echo "$NPM_OUTPUT"
  echo "Run 'npm install', stage package-lock.json, then retry /commit."
  exit 1
fi
```

**On failure**: report the error, **stop**. The developer must run `npm install` and stage the updated lock file before committing.

### Blocking: Type Check & Lint

Run these in parallel:

```bash
npx tsc --noEmit
npm run lint
```

**On failure:**
- `tsc` errors → report the errors, **stop**. Do not attempt to fix — the current task is committing, not editing.
- Lint errors → run `npm run lint -- --fix`. If files were modified by `--fix`, re-stage them (`git add` the affected files). Then re-lint. If still failing, report errors, **stop**.

**On pass:** continue to Step 3.

### Advisory Flags (non-blocking)

After checks pass, compute advisory notes from the changed files. Display after the commit plan in Step 3. These **never block** a commit.

**Critical files** — flag if any staged file is in this list:

| File | Risk |
|------|------|
| `src/lib/extraction.ts` | VLM call, core extraction logic |
| `src/lib/confidence.ts` | Composite confidence scorer |
| `src/lib/schema.ts` | Zod schemas (extraction output shape) |
| `src/lib/validation.ts` | Business rule checks (provider registry, ref format) |
| `src/app/api/extract/route.ts` | Extraction API endpoint |
| `vercel.json` | `maxDuration` for VLM timeout |
| `next.config.ts` | Security or image handling config |

**Suggested test suite** — match top-to-bottom, first match wins:

| If changed files include... | Suggest |
|---|---|
| `src/lib/extraction.ts` | `npx tsx scripts/eval-extraction.ts` (full eval against golden dataset) |
| `src/lib/confidence.ts` | `npx tsx scripts/eval-extraction.ts` (confidence affects scoring) |
| `src/lib/schema.ts` | `npx tsc --noEmit` (Zod schemas are type-checked) |
| `src/lib/validation.ts` | `npx tsx scripts/eval-extraction.ts` (validation affects eval) |
| `src/app/api/extract/route.ts` | `npx tsx scripts/eval-extraction.ts` (end-to-end extraction) |
| Any other `src/` file | `npx tsc --noEmit && npm run lint && npm run build` |
| Only `Knowledge/*.md` | No tests needed |

**Uncommitted changes** — after planning commits in Step 3, cross-reference the planned files against `git status --short`. If there are changed files not included in any planned commit, warn: "⚠️ Uncommitted changes not in this commit plan: `<file list>`. Save and stage before proceeding, or commit separately."

**Cross-thread isolation** — multiple agents may work in the same repo simultaneously. Only stage files that appear in this conversation's context as having been modified by this session. If `git status` shows modified (`M`) or untracked (`??`) files you did not touch in this conversation, leave them completely unstaged. Never commit another agent's work, even if it looks related. If a file appears in `git status` but you have no memory of modifying it this session, skip it and warn: "⚠️ `<file>` is modified but was not touched in this session — leaving it unstaged."

**High-risk file regression** — if `src/lib/extraction.ts` or `src/lib/confidence.ts` is in the changed files, warn: "⚠️ Core extraction or scoring modified — run `npx tsx scripts/eval-extraction.ts` before pushing. Silent accuracy regressions are hard to catch visually."

## Step 3: Plan & Execute

Group files by independent intent using the splitting rules. Plan the commits, then execute immediately without confirmation.

For each group, determine:

- **Type** from the conventional commit types table
- **Message** following the commit message rules
- **Files** to stage for this commit

Present the plan:

```
### Commit Plan (N commits)

**1.** `type: message`
   - `path/to/file1.ts`
   - `path/to/file2.ts`

**2.** `type: message`
   - `path/to/file3.ts`
```

### Execute

1. For each planned commit: `git add` specific files per commit (never `-A` or `.`), then `git commit -m "<message>"`
2. Show `git log --oneline -n N` to confirm
3. Show advisory flags from Step 2 (critical files, suggested tests) — if any apply

---

# CI Mode

Activated when `$ARGUMENTS` contains `ci` **or** env `CI=true`. Autonomous — no interactive prompts, no confirmation. Other CI skills (autofix, test) either delegate to this skill or follow its conventions when committing.

> **Note**: CI mode is preserved for completeness but not actively used in Pit 1's 5-hour prototype scope. It may be activated if the project extends beyond the interview.

## CI Git Context

The workflow runs `git reset --soft origin/main` — all changes are staged. **`git diff --cached` is the canonical diff source.** `git diff HEAD` (without `--cached`) shows nothing.

## CI Step 1: Gather Changes

1. **Read `git diff --cached`** — the only source of truth in CI (no conversation context)
2. **Infer intent from paths and diff content**:
   - `Knowledge/*.md` changed + source files → doc sync with code changes (type: `fix` or `docs`)
   - Only `tests/` files changed → test fix (type: `test`)
   - Only `Knowledge/*.md` changed → doc sync (type: `docs`)
   - Mixed source files → analyze hunks to determine if coupled or independent
3. If no staged changes → report "Nothing to commit" and stop

## CI Step 2: Plan Commits

Same splitting rules and message rules as local mode, with these additions:

- **🤖 prefix**: All CI commit messages start with `🤖`
- **Batch when ambiguous**: If splitting intent is unclear from the diff alone, prefer a single well-described batch commit over incorrect splits. The coupling rule applies — when in doubt, commit together.
- **Finding-based splitting**: Not actively used — Pit 1 is a 5-hour prototype without nightly autofix workflows. CI mode is preserved for future use but not currently invoked.

## CI Step 3: Execute

1. **No confirmation** — plan and execute immediately
2. For each planned commit:
   - `git reset HEAD` — unstage everything first to start clean
   - `git add <specific files>` — stage only this commit's files
   - `git commit -m "🤖 <type>: <message>"`
3. Never use `git add -A` or `git add .`

## Bail-out Conditions

| Condition | Action |
|-----------|--------|
| No staged changes | Report "Nothing to commit", exit cleanly |
| `git commit` fails | Report error with `git status` output, **do not retry** |
| Merge conflict | Report error, **do not attempt resolution** |

Maximum: **1 attempt** per commit. If it fails, report and stop.

## Structured Output

End with a summary suitable for PR comments:

```
## Commits Created

| # | Message | Files |
|---|---------|-------|
| 1 | 🤖 fix: ... | file1.ts, file2.ts |
| 2 | 🤖 docs: ... | Knowledge/xxx.md |

**Total**: N commit(s), M file(s)
```

If nothing to commit:
```
## Commits Created

No changes to commit.
```

---

## Examples

**Local — coupled changes stay together:**
```
feat: add churn risk column to org health tab
 - src/components/ChurnRiskColumn.tsx
 - tests/churn-risk-column.test.ts
```

**Local — independent intents split:**
```
1. fix: resolve off-by-one in pass rate threshold
   - src/lib/pass-rate.ts

2. docs: update pass rate docs to reflect new threshold
   - Knowledge/development.md
```

**CI — fix with doc sync:**
```
1. 🤖 fix: handle missing reference number in extraction
   - src/lib/extraction.ts

2. 🤖 docs: update extraction docs for missing ref handling
   - Knowledge/development.md
```
Code change and doc update are independent intents → split. Doc describes the fix but can be reverted separately.

**CI — ambiguous intent, batched:**
```
🤖 refactor: extract shared confidence signal helpers
 - src/lib/confidence.ts
 - src/lib/extraction.ts
```
Coupled changes in same module area → batch together.
