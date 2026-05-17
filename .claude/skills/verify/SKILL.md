---
name: verify
description: "Intelligent PR quality gate: build gate + scoped tests + local report-only review. Replaces predeploy. Called by create-pr before push."
allowed-tools:
  - Bash
  - Read
  - Grep
  - Agent
argument-hint: "[ci] [--skip-review]"
---

# Verify — Intelligent PR Gate

Run the full quality gate before opening a PR. Three tiers: build gate, scoped tests, local report-only review. Replaces the old `predeploy` skill. Called by `create-pr` before push.

## Step 1: Pre-Checks

### Dependency Sync Check

Verify that `package-lock.json` is in sync with `package.json`. An out-of-sync lock file causes `npm ci` to fail in CI with `Missing: <pkg> from lock file`.

**Skip** if only `Knowledge/`, docs, or `.md` files changed.

```bash
set +e
NPM_OUTPUT=$(npm ci --dry-run 2>&1)
NPM_EXIT=$?
set -e

if [ $NPM_EXIT -ne 0 ]; then
  echo "⚠️ Lock file out of sync (exit code $NPM_EXIT)"
  echo "$NPM_OUTPUT"
  npm install
  git add package-lock.json
  git commit -m "chore: sync package-lock.json with package.json"
fi
```

If lock file was regenerated and committed, continue to Tier 1 — build can now proceed.

### Uncommitted changes
```bash
git status --short
```
If there are uncommitted changes, warn: "You have uncommitted changes. Commit before opening a PR."

### Regression warning
```bash
git diff origin/main --name-only 2>/dev/null | grep "src/lib/resolvers/"
```
If modified, warn: "Resolver files in `src/lib/resolvers/` were changed. Run `npx tsx tests/run.ts smoke:canonical` before opening a PR to validate resolver output (0 API calls, ~15s)."

## Step 2: Tier 1 — Build Gate (always)

Run sequentially with early exit:
```bash
npx tsc --noEmit
npm run lint
npm run build
```

On failure, identify which phase failed (TypeScript, Lint, Build) and provide targeted guidance:

| Failed phase | What to check |
|---|---|
| **TypeScript** (`tsc --noEmit`) | Type mismatch or missing import. Fix production code. |
| **Lint** (`npm run lint`) | Try `npm run lint -- --fix` for auto-fixable issues. |
| **Build** (`npm run build`) | Import/export errors, missing modules, or Next.js config issues. |

**Do not proceed to Tier 2/3 if this fails.**

## Step 3: Tier 2 — Scoped Test (intelligent)

- Get changed files: `git diff origin/main --name-only 2>/dev/null`
- **Skip entirely** if only `Knowledge/`, `tests/nightly/`, or `.md` files changed — note "No runtime tests needed (docs/config only)"
- If `git diff origin/main` fails (no remote, fresh clone): warn and fall back to `git diff HEAD~1 --name-only` for single-commit diffs, or skip if no prior commits exist.
- **Delegate to `@test` auto mode** via sub-agent:
  ```
  Run the test skill in auto mode. The changed files are: <list from git diff origin/main --name-only>.
  Use the /test skill's decision tree to select and run the appropriate suite.
  Return: suite name, pass/fail, number of tests, any failures.
  ```
- On failure: stop. Report the failing tests.
- On pass: record `TEST_SUITE` and `TEST_RESULT` for the report.

**Expected durations**:
| Suite | Duration | API calls |
|-------|----------|-----------|
| `smoke:mcp` | ~3s | 0 |
| `smoke:canonical` | ~25s | 0 |
| `smoke:shared` | ~30s | 0 |
| `smoke:poc` | ~12s | 3 |
| `smoke` | ~73s | 3 |
| `verify` (build + smoke) | ~120s | 3 |

If Tier 2 exceeds 2× the expected duration, warn: "Tests are taking longer than expected. Consider checking for hung processes."

## Step 4: Tier 3 — Local Report-Only Review (conditional)

**Local mode only** (not CI, not when `$ARGUMENTS` contains `ci` or `--skip-review`, not when env `CI=true`):

- **Skip if** only `Knowledge/`, `tests/`, or `.md` files changed
- Get diff: `git diff origin/main` (working tree vs origin/main)
- **Delegate to `@review`** via sub-agent with these EXACT instructions:
  ```
  Run the review skill in report-only mode against the diff from origin/main.
  Diff source: use `git diff origin/main` and `git diff origin/main --name-only`
  DO NOT write to Knowledge/Plans/Backlog.md — skip Step 4 (Update Registry) entirely.
  DO NOT assign F-ids — report findings without IDs.
  Classify findings normally (impact, auto-fixable) but output to console only.
  Return: findings list with classification, total count by severity.
  ```
- After review returns, the agent reviews findings and fixes what it can.
- If fixes were made, re-run `verify` **once** (this bounds the loop to prevent infinite iteration). After one re-run, proceed regardless — CI will catch remaining issues.
- **CI mode** or **--skip-review**: Skip entirely — `claude-review.yml` handles CI review, and `--skip-review` allows rapid iteration (build + test only).

### Local findings output

After Tier 3 review completes (and findings were returned), write the findings to `.claude/local-findings.json` so `@autofix --local` can pick them up:

```bash
# Write findings as JSON for @autofix --local consumption
cat > .claude/local-findings.json << 'EOF'
<JSON array of findings from the review sub-agent>
EOF
```

The JSON format is:
```json
[
  {
    "file": "src/lib/example.ts",
    "line": 42,
    "checklist": "checks-general.md §3",
    "description": "One-line description of the finding",
    "impact": "Low|Medium|High",
    "autoFixable": true|false,
    "fixHint": "What correct looks like"
  }
]
```

If review found no findings, do NOT create the file. `@autofix --local` checks for its existence.

## Step 5: Risk Assessment

These files affect production behavior. If any were modified, pay extra attention:

| File | Risk |
|---|---|
| `src/proxy.ts` | Route protection — **never create `src/middleware.ts`** (causes build error) |
| `src/auth.ts` | `@qa.tech` domain check |
| `vercel.json` | `maxDuration: 120` — allows slow LLM calls to complete |
| `next.config.ts` | HTTP security headers (CSP, HSTS, X-Frame-Options) |
| `src/app/api/mcp/route.ts` | MCP endpoint — auth + tool dispatch |
| `src/lib/mcp/auth.ts` | MCP token validation — Vercel KV lookup |
| `src/lib/resolvers/poc-resolver.ts` | POC resolver — canonical POC data (org discovery, pass rates, trends, integrations) |
| `src/app/.well-known/oauth-authorization-server/route.ts` | OAuth metadata discovery (9 fields, public, bypassed by proxy) |
| `src/app/api/oauth/register/route.ts` | OAuth DCR — creates client, stores in KV (90-day TTL) |
| `src/app/api/oauth/authorize/route.ts` | OAuth authorize — validates params, renders consent UI, echoes state |
| `src/app/api/oauth/token/route.ts` | OAuth token exchange — PKCE verification, single-use code (5-min TTL) |

**Never create `src/middleware.ts`** — Next.js 16 uses `src/proxy.ts`. Both cause build error.

Run: `git diff origin/main --name-only` checked against the Critical Files table above.

Report any critical files modified in the diff with their risk notes.

## Step 6: Report

### On Pass:
```
## Verify Gate

**Build**: ✅ tsc + lint + build passed
**Tests**: <suite> — ✅ <N> passed
**Review**: ✅ <N> findings (<M> auto-fixable) — all addressed locally (or "skipped — CI handles review")
**Risk assessment**: <list critical files modified, or "No critical files modified.">

All checks passed. Ready to merge.
```

### On Fail:
Report which tier failed with targeted guidance. **Do not merge if this fails.** Fix root cause first.

## Branch Readiness Audit

When a branch has many commits ahead of main and needs thorough validation before deploy, follow this process.

### Step 1: Understand the diff

```bash
git log --oneline main..HEAD | head -40
git diff --stat main..HEAD
git diff --name-only main..HEAD
```

Categorize changes into: new functions, modified functions, new components, config changes, doc-only changes.

### Step 2: Map changes to existing test coverage

For each changed production file, check if it has corresponding tests:

```bash
grep -r "import.*from.*<production-file>" tests/ --include="*.test.ts" -l
```

If a changed file has no test importing it, that's a coverage gap.

### Step 3: Run the build + smoke gate

```bash
npm run test:verify
```

Must pass before proceeding. Fixes build issues, type errors, lint violations.

### Step 4: Run quarantined tests that cover changed code

Quarantined tests are not in CI but may cover changed code. Run them manually:

```bash
# Date/timezone helpers (2 Steep API calls, quarantined to reduce API usage)
# Only run if date/timezone logic was modified.
npx tsx tests/smoke/date-helpers.test.ts
```

### Step 5: Identify coverage gaps

For each changed production function/feature, ask:
1. Is there a test that imports and exercises this function?
2. Does the test cover the new behavior (not just old behavior)?
3. Are edge cases tested (empty input, boundary values, error paths)?

Common gaps when adding new features:
- New pure functions in `constants.ts` or `utils.ts` without unit tests
- New `timeGrain` or `breakdownBy` values in `tab-configs.ts` without structural validation
- New resolver logic in `src/lib/resolvers/*.ts` without fixture-based tests
- New zero-fill or data transformation logic without edge case tests

### Step 5b: Spot-check key invariants

Verify the most commonly-violated invariants from `Knowledge/development.md`:

| Invariant | Check |
|-----------|-------|
| #4: No `src/middleware.ts` | `ls src/middleware.ts` → must not exist |
| #6: Cascade invalidation | `grep "invalidatePayingCascade" src/app/(dashboard)/actions.ts` → must be present if paying data was touched |
| #8: `CREATED_TESTS` uses LATEST | `grep "CREATED_TESTS" src/lib/resolvers/*.ts` → no SUM aggregation for this metric |
| #12: Zero-fill required | If weekly trend data was modified, verify `zeroFillWeekly()` is called |
| #20: Server/client boundary | `grep -l '"use client"' src/app/(dashboard)/page.tsx` → must NOT match (page.tsx is server-only) |
| Non-Steep cascade invalidation ⚠️ | If diff adds a new resolver in `src/lib/resolvers/` for a non-Steep data source, verify cascade invalidation covers the new cache keys. **Advisory** — warn but do not block. See details below. |

**Non-Steep data source check** (conditional — advisory, does not block gate): Run `git diff main..HEAD --diff-filter=A --name-only | grep "src/lib/resolvers/"` to identify **newly added** resolver files. For each new resolver:
1. Find its cache key namespace in `CANONICAL_KEYS` (in `src/lib/resolvers/canonical-cache.ts`) — verify it exists
2. Verify a cascade function (e.g., `invalidatePayingCascade()`, `invalidatePocCascade()`) deletes the new key — or a new cascade function exists for the new source
3. If the resolver enriches another source's records (e.g., Linear data merged onto customer records), verify that cascade invalidation for the enriched source also invalidates the enriching source's keys
4. Check `tests/smoke/` for at least one test that exercises the invalidation path

If any check fails, warn but do not block: "New data source `<name>` may have incomplete cascade invalidation. Consider adding tests before merge."

### Step 6: Write gap tests

Use the test-new skill pattern. Key rules:
- Import production code directly — never duplicate logic
- Use `check()` helper — never vitest
- Mock SteepQueryClient at boundaries, never mock pure functions
- Register in `tests/run.ts` in the correct group
- **Run `npx tsc --noEmit` after writing** — catches type errors before commit

### Step 7: Run regression suite (if registered)

The regression suite is currently empty — canonical coverage lives in `SMOKE_CANONICAL` tests. If `REGRESSION_TESTS` is populated in `tests/run.ts`, run:

```bash
npx tsx tests/run.ts regression
```

Otherwise, skip this step — canonical coverage was already validated in Step 3.

### Interpreting regression failures

Not all regression failures are blocking:
- **Steep data availability** (metric returns fewer rows than expected): non-blocking if the production code handles it (e.g., zero-fill compensates). Adjust `expectMinRows` or exclude from strict contract checks.
- **API errors** (500/400 from Steep): blocking — investigate whether the query is malformed.
- **Metric not found** (metricId returns 404): blocking — the metric may have been deprecated.

### Registration checklist

After writing new tests, verify:
- [ ] Each new test file is registered in `tests/run.ts`
- [ ] The test is in the correct group (`SMOKE_POC`, `SMOKE_SHARED`, `SMOKE_MCP`, `REGRESSION_TESTS`)
- [ ] The timeout is appropriate (20_000 for pure unit tests, 60_000 for API tests)
- [ ] `npx tsx tests/run.ts smoke` passes with the new tests included
- [ ] `npx tsc --noEmit` passes (catches type errors in test files)

### When is the branch ready to deploy?

Stop investigating and merge when **all** of these are true:

| # | Criterion | How to verify |
|---|-----------|---------------|
| 1 | Build + smoke gate passes | `npx tsx tests/run.ts verify` exits 0 |
| 2 | No production-affecting test failures | Existing tests that cover changed code all pass |
| 3 | New behavior has test coverage | Every new exported function or changed code path has at least one `check()` exercising it |
| 4 | New tests are registered | `npx tsx tests/run.ts smoke` includes them and passes |
| 5 | Type errors are clean | `npx tsc --noEmit` passes |
| 6 | Regression failures are understood | Any failure in quarantined/regression tests is classified as Steep data availability (non-blocking) or code bug (blocking). If all failures are data availability, note them in the PR and proceed. |

**You do NOT need** every quarantined test to pass. You do NOT need 100% branch coverage. You need confidence that the changed code works correctly and that the CI gate will pass on the PR.

## CI Mode

Activated when `$ARGUMENTS` contains `ci` **or** env `CI=true`. Autonomous — no interactive prompts, no deploy instructions.

### CI Behavior:
1. **Skip Step 1 pre-checks** — uncommitted changes warning and deploy instructions are local-only concerns
2. **Run Tier 1 build gate**: `npx tsc --noEmit` → `npm run lint` → `npm run build`
3. **Run Tier 2 scoped test**: `git diff origin/main --name-only` → delegate to `@test` auto mode
4. **Skip Tier 3** — CI review handled by `claude-review.yml`
5. **Run risk assessment**: `git diff origin/main --name-only` checked against Critical Files table
6. **Output structured report** — no interactive prompts, no deploy instructions
7. **Bail-out**: gate failure → report which phase failed, do NOT retry

### CI Structured Output:
```
## Verify Gate

**Gate**: ✅ All checks passed / ❌ {tier} failed
**Build**: ✅ tsc + lint + build passed / ❌ {phase} failed
**Tests**: <suite> — ✅ <N> passed / ❌ <N> failed
**Review**: skipped — CI handles review
**Duration**: ~45s

### Critical Files
{table of any critical files modified in this branch, with risk notes, or "No critical files modified."}

### Risk Assessment
- `src/lib/resolvers/` modified: Yes → ⚠️ run `smoke:canonical` before merge / No → ✅
- Uncommitted changes: N/A in CI

### Verdict
{✅ Ready to merge | ❌ Fix {tier} before merging}
```

### CI Git Context:
The workflow checks out the PR head ref directly with `fetch-depth: 0`. `git diff origin/main --name-only` is the canonical diff source for risk assessment. No soft reset — the working tree matches the PR branch tip.

### Bail-out Conditions:

| Condition | Action |
|-----------|--------|
| Build gate fails | Report which phase failed, do NOT retry |
| Tests fail | Report failures, do NOT retry |
| `npm run build` exits non-zero | Parse output, report phase, stop |
| Critical file modified | Report in risk assessment, do NOT block (human decides) |
