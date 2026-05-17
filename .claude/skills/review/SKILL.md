---
name: review
description: "Review changed files against code quality and data contract checklists. Reports findings in PR comment. Only writes HIGH/MEDIUM non-auto-fixable items to the registry. Pure sensor — never edits production code."
allowed-tools:
  - Read
  - Grep
  - Glob
  - Edit
  - Bash
  - Agent
# Edit: registry updates for HIGH/MEDIUM non-auto-fixable only | Bash: git operations in CI mode
argument-hint: "[file-path] [ci]"
---

# Code Review

Review changed files against project checklists, classify findings, and report them. **Pure sensor — reports findings, never fixes them.** Use `@autofix` to act on findings.

## Changed Files Context

!`git diff --name-only origin/main 2>/dev/null; git diff --name-only --cached 2>/dev/null; git ls-files --others --exclude-standard 2>/dev/null`
!`git diff origin/main 2>/dev/null; git diff --cached 2>/dev/null`

> **Diff source**: `git diff origin/main` (without `..`) compares the working tree against `origin/main`, capturing both committed and uncommitted changes. Works before commit, after commit, and between commits. Falls back gracefully: if no remote exists, the cached diff (`--cached`) and untracked files still provide context.
>
> **CI context**: When run in CI (argument `ci` or env `CI=true`), the repo is prepared with `git reset --soft origin/main`. All changes are staged, so `git diff --cached` is the canonical diff source. `git diff origin/main` shows the same content (working tree = staged after reset).

## Step 1: Scope + Author Intent

- If `$ARGUMENTS` names specific files → scope to those only
- Otherwise → scope to all changed files from the injected diff above
- If no files changed → report "No changes to review" and stop
- Flag if any file in `src/lib/resolvers/` is in scope (risk modifier per Decision Framework below)

**Read author intent before dispatching sub-agents.** The flat diff loses commit boundaries and rationale. Recover them.

**In CI mode** (`CI=true` or argument `ci`): `git log origin/main..HEAD` returns nothing — HEAD = origin/main after `git reset --soft`. Read commit messages and PR body from GitHub instead:
```bash
gh pr view $PR_NUMBER --json title,body,commits \
  --jq '"PR: " + .title + "\n\n" + .body + "\n\nCommits:\n" + (.commits[] | .messageHeadline + "\n" + .messageBody)'
```

**In local mode**: read from git log directly:
```bash
git log origin/main..HEAD --reverse --format="%h %s%n%b"
```

Collect into an `AUTHOR_INTENT` block and pass to every sub-agent alongside the diff. Sub-agents must use it to distinguish intentional changes from mistakes — a change that directly matches a commit message ("sync identifier renames to live API") should not be flagged as a violation without strong independent evidence. If `PR_NUMBER` is not set and CI mode is active, omit the author intent block and note the gap.

## Step 2: Dispatch Sub-Agents

The main agent coordinates — it never reads production code directly. Dispatch one sub-agent per relevant checklist context. Run review sub-agents **in parallel** (they are read-only, no edit conflicts).

Determine which checklists are relevant based on the changed files:

| If changed files include... | Dispatch sub-agent with... |
|-----------------------------|---------------------------|
| Any `.ts` or `.tsx` file | `checks-general.md` + changed files |
| Any file under `src/lib/`, `src/components/`, or `src/app/` | `checks-contracts.md` + changed files |
| Any file under `src/lib/ai/`, `src/lib/proactive-insights.ts`, or `src/lib/churn-risk-insights.ts` | `checks-ai-pipeline.md` + changed files |
| `Knowledge/development.md`, `Knowledge/ai-layer.md`, `Knowledge/infra.md`, or `Knowledge/steep-api.md` | `checks-doc-drift.md` + changed files |

**Sub-agent instructions** (pass to each sub-agent via the `Agent` tool):

```
You are a code review scanner. Your job is to find violations in the changed files.

Author intent (commit messages + PR description):
<AUTHOR_INTENT>

Use the author intent to calibrate findings:
- If a change directly matches a stated intent (e.g. "rename X to Y to match live API"), do not flag it as a violation.
- If a change looks suspicious but aligns with a stated bug fix or confirmed behavior, note the alignment rather than flagging blindly.
- Only flag as a violation if the checklist rule is broken AND the author intent does not explain or justify it.

If the changed files include UI components under `src/components/dashboard/`, read `Knowledge/ui-map.md` to understand which tabs, refs, and visual elements each component renders — use it to assess blast radius of changes.

1. Read the checklist file provided (checks-general.md, checks-doc-drift.md, checks-contracts.md, or checks-ai-pipeline.md)
2. Read each changed file
3. Run the grep patterns from the checklist against the files
4. For cross-reference integrity checks (Contract 11, P1–P8), also read related registry files even if they didn't change — the changed file may reference IDs from an unchanged registry that no longer exist
5. For each real violation (not false positive), return a finding in this exact format:

Finding: F{next-id}
File: path/to/file.ext:L{line}
Checklist: {which checklist and section}
Description: {one-line description}
Snippet: {the violating code, 3-5 lines}
Fix hint: {what correct looks like}
Auto-fixable: {Yes | No} — {reason: e.g. "dead code removal" or "requires domain judgment"}

Tools available: Read, Grep, Glob (read-only — no editing)

**Format enforcement**: Your response must contain ONLY the structured findings listed above. No preamble ("I reviewed the following files..."), no summary paragraph, no conversational text. Start your response directly with the first finding, or with "No findings." if there are none.
```

**Minimum dispatch**: Always dispatch `checks-general.md`. Dispatch `checks-contracts.md` if any production code changed. Dispatch `checks-doc-drift.md` **only** when `Knowledge/development.md`, `Knowledge/ai-layer.md`, `Knowledge/infra.md`, or `Knowledge/steep-api.md` themselves changed (reverse drift: verify doc edits still match the codebase). Do not dispatch doc-drift for production code changes.

## Step 3: Classify Findings

Collect all findings from sub-agents. For each finding, determine three properties:

**Impact**:
- **High**: Causes incorrect data display, unnecessary API costs, or blocks future work
- **Medium**: Performance regression, degraded DX, or risk that could materialize under specific conditions
- **Low**: Code smell, readability issue, or theoretical risk that hasn't materialized

**Risk modifier**: If the fix touches any file in `src/lib/resolvers/`, bump effort up one level. These files have low test coverage on their async paths — a "simple" change can break production silently. (`query-resolver.ts` is exempt — it's now a sync utility only.)

**Auto-fixable**:
- `Yes` if the fix is purely mechanical — dead code removal, typo fix, missing entry, stale text, extract pure helper with tests, Promise.all wrap on independent reads, remove unused export, YAML dedup, add missing build step
- `No` if the fix requires domain judgment, semantic changes, UI changes without visual test, or touches resolver async paths

**Assign F-ids**: Read `Knowledge/Plans/Backlog.md` to find `max(existing F-ids) + 1`. Assign sequential F-ids to ALL findings (auto-fixable and non-auto-fixable). These F-ids are used for `@autofix F123` targeting regardless of where the finding is stored.

**Route each finding based on this matrix**:

| Impact | Auto-fixable | F-id? | Stored where | Visible in comment |
|--------|-------------|-------|-------------|-------------------|
| HIGH / MEDIUM | No | ✅ | Registry + PR comment | Visible (top section) |
| Any | Yes | ✅ | PR comment only | Collapsible `<details>` |
| LOW | No | No | PR comment only | Collapsible `<details>` |

**Key rule**: The backlog file (`Knowledge/Plans/Backlog.md`) is ONLY written to when a finding is HIGH/MEDIUM impact AND NOT auto-fixable. This minimizes registry writes and eliminates most merge conflicts from parallel PRs.

## Step 4: Update Registry (HIGH/MEDIUM non-auto-fixable only)

**Skip this step entirely if no findings qualify for the registry.**

1. Read `Knowledge/Plans/Backlog.md`
2. Check existing OPEN/PLANNED items — if the referenced code was touched in this diff and the issue is gone → mark RESOLVED with today's date (in-place edit, never move entries)
3. For each new HIGH/MEDIUM non-auto-fixable finding → append at the bottom of the OPEN section

**Append-only discipline**:
- New findings are always **appended at the bottom** — never inserted in the middle, never renumbered
- Finding IDs are **monotonically increasing** — `max(existing IDs) + 1` scanned from the entire file
- Never modify, move, or delete existing findings — even if stale or duplicate
- Only touch this file when there are HIGH/MEDIUM non-auto-fixable items to add or existing items to resolve

Registry format:
```markdown
#### F{next-id}: {short title}
- **File**: `path/to/file.ext:{line-range}`
- **Status**: `{OPEN | PLANNED}`
- **What**: {description}
- **Effort**: {time estimate}
- **Risk**: {Low | Medium | High}
- **Impact**: `{High | Medium}`
- **Auto-fixable**: `No` — {reason}
```

## Step 5: Report

Return a structured summary for the PR comment. Format:

```
## 🤖 Code Review Summary

**Files reviewed**: <count> (<list with ⚠️ for high-risk files>)

### Critical Findings
| # | Category | File | Impact | Auto-fixable |
|---|----------|------|--------|-------------|
| <HIGH/MEDIUM non-auto-fixable entries, or "None"> |

<if any registry items were added or resolved>
**Registry**: <list F-ids added/resolved, or omit if none>

<details>
<summary>📋 Auto-fixable items — tag <code>@claude autofix F<id></code> to fix</summary>

| # | Category | File | Impact | Fix hint |
|---|----------|------|--------|----------|
| <auto-fixable entries with F-ids, or "None"> |

</details>

<details>
<summary>ℹ️ Low-impact notes</summary>

| Category | File | Description |
|----------|------|-------------|
| <LOW impact non-auto-fixable entries, or "None"> |

</details>
```

**Formatting rules**:
- The "Critical Findings" section is always visible — these need human attention
- Auto-fixable items go in a collapsible `<details>` section with F-ids so `@claude autofix F123` works
- LOW impact non-auto-fixable items go in a separate collapsible section without F-ids
- If a section has no entries, show "None" (don't omit the section)

## CI Mode

Activated when `$ARGUMENTS` contains `ci` or env `CI=true`.

### Commit & Push

After completing all steps, if Step 4 modified the registry:

1. `git add Knowledge/Plans/Backlog.md`
2. Commit with a descriptive message prefixed with 🤖. Then push to the current branch.

Examples:
- `🤖 Review: add F172 (KV key mismatch), resolve F110 (fixed in this PR)`
- `🤖 Review: no registry changes`

If the registry was not modified, do not commit anything. The review output goes to the PR comment only.

### Structured Output

Format the Step 5 report as a concise markdown summary suitable for a PR comment.

### No Interactive Prompts

Never ask questions or wait for approval. All decisions are autonomous. If uncertain about a finding, classify as PLANNED and move on.

### Sub-Agent Coordinator Pattern

Main agent: Scope diff → identify relevant checklists → dispatch sub-agents in parallel
  → sub-agent(checks-general.md + changed files) → scan → return findings[]
  → sub-agent(checks-contracts.md + changed files) → scan → return findings[]
  → sub-agent(checks-ai-pipeline.md + changed files) → scan → return findings[]  [when AI pipeline files changed]
  → sub-agent(checks-doc-drift.md + changed files) → scan → return findings[]  [only when core docs changed]
  → Classify all findings → Route: HIGH/MEDIUM non-auto-fixable → registry, rest → comment only
  → Update registry (if qualifying findings exist) → Report

Sub-agents are read-only (tools: Read, Grep, Glob). Main agent never reads production code.