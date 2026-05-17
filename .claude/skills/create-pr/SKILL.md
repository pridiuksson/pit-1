---
name: create-pr
description: "Lift commits onto a named branch and open a PR — without checkout. Runs build + type-check gate (with eval if extraction code changed) before pushing. Safe when another agent works on the same branch. Designed as the step after @commit."
allowed-tools:
  - Bash
  - Read
  - Glob
argument-hint: "[branch-name]"
---

# Create PR

Takes commits that landed on the current branch (often `main`) and opens a pull request — **without ever running `git checkout`**. Runs the build gate before pushing so CI acts as a confirmer, not a fixer.

The full local-to-PR flow:

```
@commit        → tsc + lint gate → commits land on current branch
@create-pr     → build gate → branch (no checkout) → push → PR
```

## Build Gate

Before pushing, run a lightweight quality check:

1. **Always**: `npx tsc --noEmit && npm run lint && npm run build`
2. **If extraction code changed**: also run `npx tsx scripts/eval-extraction.ts`
3. **If only `Knowledge/*.md` or `.md` files changed**: skip tests, only build gate

This catches type errors, lint violations, and build failures before they hit CI. For extraction pipeline changes, the eval harness catches accuracy regressions.

---

## Core Invariant

**Never run `git checkout`, `git switch`, or `git checkout -b`.**

Branch creation (`git branch <name> <sha>`) writes a ref without moving `HEAD`. Editors and parallel agents watch `HEAD` — since it never moves, they see nothing. This skill creates and pushes branches exclusively via ref writes and `git push`.

---

## Step 1: Identify Commits to PR

```bash
git log origin/main..HEAD --oneline
git rev-parse HEAD
```

- If `git log` is empty → "Nothing ahead of origin/main — nothing to PR" and stop.
- Capture `HEAD_SHA` for branch creation.

---

## Step 2: Run Build Gate

Run sequentially with early exit:

```bash
npx tsc --noEmit && npm run lint && npm run build
```

**On failure**: identify which phase failed and report. Do not create the branch or PR.

| Failed phase | What to check |
|---|---|
| **TypeScript** (`tsc --noEmit`) | Type mismatch or missing import. Fix production code. |
| **Lint** (`npm run lint`) | Try `npm run lint -- --fix` for auto-fixable issues. |
| **Build** (`npm run build`) | Import/export errors, missing modules, or Next.js config issues. |

**Extraction eval** (conditional): if any of these files changed, also run the eval harness:
- `src/lib/extraction.ts`
- `src/lib/confidence.ts`
- `src/lib/schema.ts`
- `src/lib/validation.ts`
- `src/app/api/extract/route.ts`

```bash
npx tsx scripts/eval-extraction.ts
```

**On eval failure**: report per-field accuracy drop. Do not create the branch or PR until resolved.

**Skip condition**: if all changed files are under `Knowledge/` or are `.md` files — skip tests, only run the build gate.

---

## Step 3: Determine Branch Name

If `$ARGUMENTS` contains a branch name → use it as-is.

Otherwise derive from the **first commit message** in the range (oldest first):

```bash
git log origin/main..HEAD --oneline --reverse | head -1
```

Derivation rules:
1. Strip conventional commit prefix: `type: ` → drop `type: `
2. Lowercase, replace spaces/slashes/parens with `-`
3. Remove special chars except `-` and `_`
4. Truncate to 50 chars
5. Prefix with type slug: `fix/`, `feat/`, `test/`, `docs/`, `chore/`, `refactor/`

Examples:
- `test: fix nightly API verification` → `test/fix-nightly-api-verification`
- `feat: add confidence score display` → `feat/add-confidence-score-display`
- `docs: sync metric catalog` → `docs/sync-metric-catalog`

Check for collision on origin:
```bash
git ls-remote --exit-code origin <branch-name>
```
If exists, append `-2`, `-3` until free.

---

## Step 4: Create Branch and Push (no checkout)

```bash
git branch <branch-name> <HEAD_SHA>
git push -u origin <branch-name>
```

**Never run `git checkout`** — HEAD stays where it is.

If `git branch` fails (local branch already exists): `git branch -f <branch-name> <HEAD_SHA>`.

---

## Step 5: Draft PR Title and Body

**Title**: first commit message if single commit; synthesize from the range otherwise. Max 70 chars.

### Fetch latest main

```bash
git fetch origin main
```

Ensures `origin/main` is current. Without this, a recently-merged PR on main will inflate the file count and diff scope (the local tracking branch can be hours stale).

### Check: Does this PR touch UI?

Run: `git diff origin/main..HEAD --name-only` and check against:

**Tier 1** (direct UI):
- `src/app/page.tsx`
- `src/components/**`
- `src/app/layout.tsx`
- `src/app/globals.css`

**Tier 2** (data/logic feeding UI):
- `src/lib/extraction.ts`
- `src/lib/confidence.ts`
- `src/lib/schema.ts`
- `src/app/api/extract/route.ts`

If **Tier 1** files match → `NEEDS_VV = true` (no exceptions).
If only **Tier 2** files match → inspect the actual diff. If it touches exported function signatures, return values, or data shapes consumed by components → `true`. If only comments, prompt strings, or internal constants → `false`.
If no match at all → `NEEDS_VV = false`.

If `NEEDS_VV = true`, note it in the PR body's Review context: "⚠️ UI files changed — visual verification recommended before merge."

### Body template

**Copy this template exactly. Fill in the placeholders. Do not omit sections.**

```markdown
## Summary

<2–4 bullet points covering what changed and why>

## Changed Files

<details><summary>Files changed in this PR</summary>

<For each file from `git diff origin/main..HEAD --name-only`, add one line with the key change. Example:>

- `src/lib/extraction.ts` — add missing ref number fallback extraction
- `src/lib/schema.ts` — update extraction schema with optional fields
- `eval/dataset.ts` — add edge case for missing customer name

</details>

## Quality gate

- **Build**: ✅ tsc + lint + build passed
- **Tests**: ✅ build gate passed (or: eval — ✅ N/N examples matched)
- **Review**: ⏭ local review (run manually if needed)
- **Risk assessment**: <list critical files modified, or "No critical files modified.">

## Test plan
- [x] Local: build gate passed (tsc + lint + build)
- [ ] CI: build gate
- [ ] CI: review (if applicable)

## Review context

> This section is written for the reviewer. It maps
> the flat diff back to intent so the reviewer can distinguish intentional
> changes from mistakes.

**Intentional changes that may look suspicious:**
<list any diff hunks that invert a condition, rename a value, flip an assertion,
or change a constant — with one-line rationale for each>

**Confirmed by testing:**
<what was verified before this PR — e.g. "build gate passed, eval 10/10 examples matched">

**Not touched (do not flag as missing):**
<areas deliberately left unchanged — e.g. "extraction core logic unchanged,
only schema validation updated">
```

Write the Review context section honestly — if there are no suspicious-looking changes, say so. The goal is to pre-answer the reviewer's likely questions, not to fill space.

---

## Step 5.5: Verify Body Completeness

Before opening the PR, confirm ALL required sections are present in the body. Check each one:

- [ ] `## Summary` — 2–4 bullet points
- [ ] `## Changed Files` — collapsible list with per-file one-liners
- [ ] `## Quality gate` — with Build, Tests, Review, and Risk assessment sub-items
- [ ] `## Test plan` — local + CI checklist
- [ ] `## Review context` — Intentional changes, Confirmed by testing, Not touched


If any section is missing, add it before proceeding to Step 6.

---

## Step 6: Open PR

```bash
gh pr create \
  --title "<title>" \
  --body "<body>" \
  --base main \
  --head <branch-name>
```

---

## Step 7: Report

```
## PR Created

**Branch**: `<branch-name>` (created at <short-sha>, HEAD stayed on `<current-branch>`)
**PR**: <url>
**Commits**: <N>
**Tests**: ✅ build gate passed / ⏭ skipped (docs only) / eval: ✅ N/N passed

| # | Commit |
|---|--------|
| 1 | <sha> <message> |

**Local state**: HEAD still on `<current-branch>` — no checkout performed.
**CI**: Build checks will run automatically.
```



---

## Already on a Feature Branch

If `git branch --show-current` returns something other than `main`:

- Skip branch creation entirely
- Run `git push -u origin <current-branch>` (or `git push` if tracking exists)
- Continue from Step 2 (run tests, then proceed to draft + open PR)

The "no checkout" invariant is trivially satisfied — you're already on the right branch.

---

## Error Handling

| Condition | Action |
|-----------|--------|
| Nothing ahead of `origin/main` | Report and stop — nothing to PR |
| Tests fail | Stop — report failures, do not create branch or PR |
| Branch name collision on origin | Append `-2`, `-3` until free |
| `git push` fails (non-fast-forward) | Report error — do not force push |
| `gh pr create` fails | Report error; branch already pushed, user can open PR manually |

