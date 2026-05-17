# General Code Quality Checklist

Sub-agent job description for `@review`. Scan changed files for these 6 categories of violations. Return structured findings only — no freeform text.

## How to Use This File

1. Receive a list of changed files from the coordinator
2. For each section below, run the grep patterns against changed files
3. For each hit, verify it's a real violation (not a false positive)
4. Return each finding in the structured format

---

## 1. Dead Code & Stale References

**What to grep for:**
- Unused imports: compare `import ... from` against usage in the file body
- Unreachable branches: `if (x) { ... } else { /* same body */ }`, code after `return`
- Unused exports: grep for each exported symbol across all files — zero importers = violation
- Unused function parameters: declared but never read in the body
- Stale comments: references to deleted features, completed TODOs, old architecture

**What a violation looks like:**
```ts
// Unused import
import { SomeType } from "./types";  // never referenced

// Unreachable code
return result;
console.log("never reached");  // dead code after return

// Unused export
export function helper() { ... }  // zero importers across codebase
```

**What correct looks like:**
```ts
// Only import what's used
import { UsedType } from "./types";

// No code after return
return result;

// Export only if consumed elsewhere; otherwise keep module-private
function helper() { ... }
```

**Auto-fixable?** Yes — remove unused imports, dead code, unnecessary exports. Pure mechanical deletion.

---

## 2. API Cost Discipline

**What to grep for:**
- Same `(metricId, breakdownBy, filters)` tuple appearing more than once in the same file or across tab fetch functions
- Sequential `await` calls that could be `Promise.all`
- Loops with individual API calls inside (N+1 pattern)
- Wide time windows when only the latest value is needed (check for LATEST-appropriate metrics queried with SUM)

**What a violation looks like:**
```ts
// Duplicate query — same metricId, breakdown, filters
const users = await queryMetric({ metricId: "SHwZNIgzvgIY", ... });
// ... later in same function:
const usersAgain = await queryMetric({ metricId: "SHwZNIgzvgIY", ... });

// Sequential when independent
const a = await fetchA();
const b = await fetchB();  // could be Promise.all([fetchA(), fetchB()])

// N+1 in loop
for (const org of orgs) {
  const details = await queryMetric({ filters: [org] });  // N calls
}
```

**What correct looks like:**
```ts
// Deduplicate queries
const users = await queryMetric({ metricId: "SHwZNIgzvgIY", ... });
// Reuse `users` result

// Parallel when independent
const [a, b] = await Promise.all([fetchA(), fetchB()]);

// Batch query
const allDetails = await queryMetric({ filters: [orgs] });
```

**Auto-fixable?** No — requires understanding data flow and which calls are truly independent.

---

## 3. Duplication & Copy-Paste

**What to grep for:**
- Functions with 90%+ identical bodies differing only in a parameter
- Inline logic blocks repeated 3+ times
- Two formatting/transformation functions that do nearly the same thing
- Test files that duplicate production logic instead of importing it
- Helper constants (like `VALID_RESULT_TYPES`) defined locally instead of imported

**What a violation looks like:**
```ts
// Copy-paste with one param difference
function formatPocDigest(data) {
  const parsed = data.map(d => ({ ...d, value: Number(d.metric) || 0 }));
  // ... 20 identical lines ...
}
function formatPayingDigest(data) {
  const parsed = data.map(d => ({ ...d, value: Number(d.metric) || 0 }));
  // ... same 20 lines ...
}

// Local constant duplicating production export
const VALID_RESULT_TYPES = ["PASSED", "FAILED", "SKIPPED"];  // already in src/lib/resolvers/
```

**What correct looks like:**
```ts
// Extract shared helper
function formatDigest(data, options) {
  const parsed = data.map(d => ({ ...d, value: Number(d.metric) || 0 }));
  // ... shared logic ...
}
function formatPocDigest(data) { return formatDigest(data, { type: "poc" }); }
function formatPayingDigest(data) { return formatDigest(data, { type: "paying" }); }

// Import from canonical source
import { RESULT_TYPES } from "./resolvers";
```

**Auto-fixable?** ⚠️ Only if the extraction is a pure function with existing tests. Otherwise flag for manual review.

---

## 4. Complexity & Overengineering

**What to grep for:**
- Abstractions with only one caller
- Config/options objects for things that never vary
- Wrapper functions that just forward all args: `function foo(x) { return bar(x); }`
- Feature flags or compatibility shims for features that shipped long ago
- Unnecessary type complexity: union types that are never differentiated

**What a violation looks like:**
```ts
// Single-caller abstraction
function formatValue(value: number, opts: FormatOptions) {
  // 20 lines of config handling...
  return value.toFixed(opts.decimals);
}
// Only caller:
const str = formatValue(x, { decimals: 0 });  // could just be Math.round(x).toString()

// Forwarding wrapper
async function getCanonicalData(key: string) {
  return dashboardKvCache.get(key);  // adds nothing
}
```

**What correct looks like:**
```ts
// Inline trivial cases
const str = Math.round(x).toString();

// Remove wrapper, use directly
const spec = await dashboardKvCache.get(key);
```

**Auto-fixable?** No — requires judgment about whether the abstraction has future value.

---

## 5. Formatting & Data Correctness

This section catches the most common data-layer bugs that TypeScript won't catch.

**What to grep for:**
- Raw number formatting without null handling in display code — `value.toString()`, `value.toFixed()`, `${value}` when `value` could be null/undefined (use `formatNumber()` from `utils.ts` instead, which handles null → "—")
- `new Date(year, month, day)` without `Date.UTC()` — timezone trap
- `useState(prop)` for async-loaded data — should use derived props
- Pass rate formatting: `Math.round` for integer display, thresholds (>80% green, ≥60% yellow, <60% red)
- `toLocaleString()` usage on numbers (correct) vs manual comma insertion (fragile)
- `parseMetricValue` handling of `"—"` → 0
- Currency: use `formatCurrency()` from `shared/formatting.ts`, never raw `"$" + formatNumber(v)`
- K/M/B abbreviations in any user-facing output (should NOT exist)

**What a violation looks like:**
```ts
// No null handling — crashes or shows "null"
cells.push(someValue.toString());  // TypeError if null

// Timezone trap
const date = new Date(2026, 2, 1);  // local timezone, shifts in UTC

// Stale state
const [data, setData] = useState(propData);  // frozen on first render

// Wrong aggregation for cumulative metric
queryMetric({ metricId: "C-ocF-18qh-a" }); // Created Tests is CUMULATIVE — must use LATEST, not SUM
```

**What correct looks like:**
```ts
// Null-safe formatting (formatNumber handles null → "—")
cells.push(formatNumber(someValue));

// UTC-safe date
const date = new Date(Date.UTC(2026, 2, 1));

// Derived prop
function MyChart({ data }: Props) {
  return <Chart data={data} />;  // always current
}

// LATEST for cumulative
queryMetricByNameOrgLatest({ metricId: "C-ocF-18qh-a" });
```

**Key formatting invariants** (from `data-transformation-refactor.md`):
1. Pass rate thresholds: 🟢 >80%, 🟡 ≥60%, 🔴 <60%, skip if total < 10
2. No K/M/B abbreviations in any user-facing output
3. Integer display uses `toLocaleString()` → comma-separated
4. Currency = `formatCurrency()` from `shared/formatting.ts`
5. Pass rate = `Math.round(pct)` → integer percentage
6. `parseMetricValue` handles `"—"` → 0 gracefully

**Auto-fixable?** Yes for timezone (wrap with `Date.UTC`), formatter swap, and `useState` → derived prop. No for aggregation semantics changes.

---

## 6. Lazy Generation & KV Cache Gotchas

These are high-value checks because the bugs are invisible at runtime:

**What to grep for:**
- `generateOrgInsights(`, `generatePayingOrgInsights(`, `generateChurnRiskInsightsFromCanonical(` called with `.catch(warn)` without `await` — fire-and-forget generation
- `refreshAllDataWithProgress` missing new tab's cache key in `deleteCanonicalData` step or missing new `runStep` for data resolution
- `getCanonicalData`, `setCanonicalData`, `deleteCanonicalData` — verify all three touchpoints exist for every key in `CANONICAL_KEYS` and `INSIGHT_KEYS`
- KV env vars missing: `getCanonicalData` / `setCanonicalData` now throw via `kvConfig()` — verify callers handle errors (page.tsx already does)

**What a violation looks like:**
```ts
// Fire-and-forget — returns null to UI
generateOrgInsights().catch(console.warn);
return null;

// Missing invalidation — insights stay stale after Refresh
await deleteCanonicalData(CANONICAL_KEYS.poc);
await deleteCanonicalData(CANONICAL_KEYS.paying);
// forgot: await deleteCanonicalData(INSIGHT_KEYS.poc);
// forgot: await deleteCanonicalData(INSIGHT_KEYS.paying);
// forgot: await deleteCanonicalData(INSIGHT_KEYS.churnRisk);
```

**What correct looks like:**
```ts
// Awaited — returns real data to UI
const insights = await generateOrgInsights();
return insights;

// Full invalidation — all canonical keys + all insight keys
await deleteCanonicalData(CANONICAL_KEYS.poc);
await deleteCanonicalData(CANONICAL_KEYS.paying);
await deleteCanonicalData(CANONICAL_KEYS.company);
await deleteCanonicalData(CANONICAL_KEYS.productUsage);
// Plus cascade: invalidatePayingCascade() covers paying + churn-risk insights
await invalidatePayingCascade();
await deleteCanonicalData(INSIGHT_KEYS.poc);
```

**Auto-fixable?** No — requires understanding the specific cache key structure and async flow.

---

## 7. Null Safety & Input Guards

These catch the most common runtime crashes that TypeScript's type system allows through `as any` casts, optional chaining gaps, and spread operators on potentially null values.

**What to grep for:**
- Spread/destructuring of function parameters without null guards: `[...param]`, `Object.keys(param)`, `{ ...param }` where `param` could be null/undefined
- Serialization functions that transform values without null checks: `String(null)` → `"null"`, `undefined.toString()` → crash
- Public functions that accept optional params but don't handle the missing case
- Feature-gated code paths that fall through to the same implementation as the non-gated path
- `process.cwd()` used for file paths — fragile across working directories; prefer `dirname(fileURLToPath(import.meta.url))` (works in tsx, native Node, and Cloudflare Workers). Avoid bare `import.meta.dirname` — tsx doesn't polyfill it.

**What a violation looks like:**
```ts
// Spread on potentially null input — crashes if trend is null/undefined
function compress(trend: number[] | null) {
  const copy = [...trend];  // TypeError: trend is not iterable
}

// Serialization without null guard
function serialize(val: number | undefined) {
  return "$" + val;  // "$undefined" when val is undefined
}

// Feature flag has no effect — both branches do the same thing
function format(data: Data) {
  if (USE_SLIM_FORMAT) {
    return fullFormat(data);  // should be slimFormat(data)
  }
  return fullFormat(data);
}

// Fragile path resolution
const basePath = process.cwd();  // breaks if run from different directory
```

**What correct looks like:**
```ts
// Early return for null/empty input
function compress(trend: number[] | null): TrendSummary {
  if (!trend || trend.length === 0) return emptyTrendSummary();
  const copy = [...trend];
  // ...
}

// Null-safe serialization
function serialize(val: number | undefined): string {
  if (val == null) return "—";
  return "$" + formatNumber(val);
}

// Feature flag actually changes behavior
function format(data: Data) {
  if (USE_SLIM_FORMAT) {
    return slimFormat(data);
  }
  return fullFormat(data);
}

// Deterministic, tsx-compatible path resolution
import { dirname } from "node:path";
import { fileURLToPath } from "node:url";
const __dirname = dirname(fileURLToPath(import.meta.url));
const basePath = __dirname;
```

**Auto-fixable?** Yes for adding early-return guards and null coalescence (`val ?? default`). Yes for `process.cwd()` → `dirname(fileURLToPath(import.meta.url))`. No for feature flag wiring (requires understanding the intended slim format output).

---

## 8. Server/Client Component Boundary

Invariant #20: `page.tsx` is a Server Component, `dashboard-content.tsx` is `"use client"`. Server-only imports must never appear in client files. TypeScript compiles fine but runtime explodes.

**What to grep for:**
- Find all files with `"use client"` directive under `src/app/(dashboard)/`
- In those files, grep for imports from: `~/auth`, `~/lib/server/*`, `~/proxy`, direct `kv.*` calls, `getCanonicalData`, `setCanonicalData`, `deleteCanonicalData`, `auth()`, `getAuthedUser()`
- These are server-only functions that cannot be imported in client components

**What a violation looks like:**
```ts
// In dashboard-content.tsx (has "use client")
import { auth } from "~/auth";
// or
import { getCanonicalData } from "~/lib/resolvers/canonical-cache";
// or
import { getAuthedUser } from "~/lib/server/user";

// Crashes at runtime — auth() uses server-only cookies,
// getCanonicalData accesses KV which is unavailable in the browser bundle
```

**What correct looks like:**
```ts
// page.tsx (Server Component — no "use client")
import { auth } from "~/auth";
import { getCanonicalData } from "~/lib/resolvers/canonical-cache";

export default async function DashboardPage() {
  const session = await auth();
  const data = await getCanonicalData("paying:insights");
  return <DashboardContent session={session} data={data} />;
}

// dashboard-content.tsx ("use client")
"use client";
// Server-only data arrives as serializable props, never imported directly
export function DashboardContent({ session, data }: Props) { ... }
```

**Auto-fixable?** No — requires understanding which data the client actually needs and restructuring the prop interface from `page.tsx` → `DashboardContent`.

---

## 9. Cascade Invalidation Completeness

Invariant #6 and #15: when paying data changes, both paying insights AND churn-risk insights must be invalidated via `invalidatePayingCascade()`. If someone adds a new insight key without updating the cascade, stale data silently persists.

**What to grep for:**
- All keys in `INSIGHT_KEYS` in `src/lib/resolvers/canonical-cache.ts`
- All `deleteCanonicalData` calls in `refreshAllDataWithProgress()` in `src/app/(dashboard)/actions.ts`
- Check that cascade functions cover all dependent keys — every INSIGHT_KEY must appear in the refresh pipeline's delete step

**What a violation looks like:**
```ts
// canonical-cache.ts — new key added
const INSIGHT_KEYS = {
  paying: "ai:insights:paying",
  churnRisk: "ai:insights:churn-risk",
  productUsage: "ai:insights:product-usage",  // newly added
};

// actions.ts — refresh function NOT updated
async function refreshAllDataWithProgress() {
  await deleteCanonicalData(INSIGHT_KEYS.paying);
  await deleteCanonicalData(INSIGHT_KEYS.churnRisk);
  // Missing: INSIGHT_KEYS.productUsage — stale data persists after refresh
}
```

**What correct looks like:**
```ts
// canonical-cache.ts
const INSIGHT_KEYS = {
  paying: "ai:insights:paying",
  churnRisk: "ai:insights:churn-risk",
  productUsage: "ai:insights:product-usage",
};

// actions.ts — every INSIGHT_KEY is deleted during refresh
async function refreshAllDataWithProgress() {
  for (const key of Object.values(INSIGHT_KEYS)) {
    await deleteCanonicalData(key);  // covers all keys, including new ones
  }
  // ... then regenerate
}
```

**Auto-fixable?** No — requires understanding dependency relationships between cache keys and which cascades must fire.

---

## 10. Test Coverage for New Exports

The `@test` skill has a post-test coverage check, but the `@review` skill has no equivalent. New exported functions without tests slip through PR review.

**What to grep for:**
- In the diff, find new `export function` or `export const` declarations in `src/lib/`
- Search `tests/` for imports of those symbols
- If zero test imports found → flag

**What a violation looks like:**
```ts
// churn-resolver.ts — new export with no tests
export function computeChurnScore(customer: PayingCustomer): number {
  const { executions, passRate, trend } = customer;
  // ... scoring logic ...
  return score;
}

// No file in tests/ imports or references computeChurnScore
```

**What correct looks like:**
```ts
// churn-resolver.ts — export exists
export function computeChurnScore(customer: PayingCustomer): number { ... }

// tests/churn-resolver.test.ts — at least one test exercises it
import { computeChurnScore } from "../src/lib/resolvers/churn-resolver";

describe("computeChurnScore", () => {
  it("returns 0 for inactive customer", () => {
    expect(computeChurnScore(inactiveCustomer)).toBe(0);
  });
});
```

**Auto-fixable?** Yes — the fix is to note the gap and suggest `/test-new <function>`, not to write the test itself.

---

## 11. Unmemoized Object.fromEntries Passed to Hooks (React Error #185)

The infinite re-render loop pattern: component derives a new object from props
(`Object.fromEntries()`) and passes the result to a custom hook that has
`useEffect([param])` + `setState`. New ref every render → effect fires →
setState → re-render → loop.

**What to grep for (in changed `.tsx` files):**
- `Object.fromEntries(` — rare in React components, almost always a data transformation. High signal, low noise.

Do NOT grep for `.map(`, `.filter(`, `{ ...spread }` — these appear in virtually every
React component for JSX rendering and produce too many false positives.

For each `Object.fromEntries(` hit: check if the result is passed to a custom hook
call. If so, verify it's wrapped in `useMemo`.

**What a violation looks like:**
```tsx
const notesContent = notes
  ? Object.fromEntries(Object.entries(notes).map(([k, v]) => [k, v.content]))
  : null;
const { localNotes } = useNotes(notesContent);  // 💥 infinite loop if useNotes has useEffect + setState
```

**What correct looks like:**
```tsx
const notesContent = useMemo(
  () => notes ? Object.fromEntries(Object.entries(notes).map(([k, v]) => [k, v.content])) : null,
  [notes],
);
const { localNotes } = useNotes(notesContent);  // ✅
```

**Auto-fixable?** Yes — wrap the derivation in `useMemo` with the source variable as dependency.

---

## Structured Output Format

Return each finding in this exact format. No freeform text:

```
Finding: F{next-id}
File: path/to/file.ext:L{line}
Checklist: checks-general.md section {1-10}
Description: {one-line description of the violation}
Snippet: {the violating code, 3-5 lines}
Fix hint: {what correct looks like}
```

The coordinator handles classification (Fix Now / Document / Plan) — you only report findings.