# Data Contract Checklist

Sub-agent job description for `@review`. Detect data contract violations that TypeScript can't catch. These are the most dangerous bugs in the project — they cause silent data loss or incorrect display with no error message.

## Why This Matters

The Steep Dashboard uses a canonical data architecture where TypeScript's type checking provides almost no protection at the boundaries:
1. **Resolver** (domain functions) — transforms Steep API data into canonical types (`CanonicalPocData`, `CanonicalPayingData`, etc.)
2. **Server Actions** (`actions.ts`) — reads canonical data from KV cache and passes it as typed props to React components
3. **Tab Components** — renders canonical data directly (no intermediate format, no `any`-typed registry)

A mismatch between the resolver output shape and what the component expects causes silent failure: empty charts, wrong data, missing columns. TypeScript sees the typed props flowing correctly but can't validate the actual data shape coming from the Steep API through the resolver.

## How to Use This File

1. Receive a list of changed files from the coordinator
2. Determine which contract layer(s) the file touches
3. Check the corresponding cross-references below
4. Return each contract violation in the structured format

---

## Contract 1: Resolver Output ↔ Component Props

**What to grep for:**
```bash
# Find canonical type shapes produced by resolvers
grep -rn "return { ok: true" src/lib/resolvers/

# Find prop interfaces in tab components
grep -rn "interface.*Props" src/app/(dashboard)/tabs/

# Find where server actions pass data to components
grep -rn "getCanonical" src/app/(dashboard)/actions.ts
```

**What a violation looks like:**
```tsx
// Resolver produces CanonicalPocData with customers[].passRate
// Tab component expects passRate but server action doesn't pass it:
<PocTab customers={data.customers} summary={data.summary} />
// But PocTab also tries to read data.passRateTrend from props — undefined
```

**What correct looks like:**
```tsx
// Server action returns full canonical data
const data = await getCanonicalData<CanonicalPocData>(CANONICAL_KEYS.poc);
// Tab component receives complete typed props matching the canonical type
<PocTab data={data} />
```

**How to verify:** For each tab component, compare its prop interface against the canonical type produced by the resolver. Every field the component accesses must exist in the canonical type.

---

## Contract 2: Server Action ↔ KV Cache Key Type Alignment

**What to grep for:**
```bash
# Find server action cache reads
grep -rn "getCanonicalData" src/app/(dashboard)/actions.ts

# Find canonical cache key definitions
grep -rn "CANONICAL_KEYS\|INSIGHT_KEYS" src/lib/resolvers/canonical-cache.ts
```

**What a violation looks like:**
```ts
// Action reads with wrong type parameter
const data = await getCanonicalData<CanonicalPocData>(CANONICAL_KEYS.paying);
// Reads paying data but deserializes as POC type — shape mismatch, silent corruption
```

**What correct looks like:**
```ts
// Type parameter matches the cache key
const data = await getCanonicalData<CanonicalPocData>(CANONICAL_KEYS.poc);
const data = await getCanonicalData<CanonicalPayingData>(CANONICAL_KEYS.paying);
```

**How to verify:** For each `getCanonicalData<T>()` call in `actions.ts`, verify that `T` matches the canonical type produced by the resolver that writes to that key.

---

## Contract 3: yKeys Must Be `["metric"]`

**Invariant**: The resolver always outputs the value column under the key `"metric"`. Specs must reference `yKeys: ["metric"]`, never the metric's label or identifier.

**What to grep for:**
```bash
grep -rn "yKeys" src/
```

**What a violation looks like:**
```json
{ "yKeys": ["test_executions"] }
```

**What correct looks like:**
```json
{ "yKeys": ["metric"] }
```

---

## Contract 4: xKey/nameKey Must Use Dimension IDs

**Invariant**: Breakdown data is output under the dimension's ID (e.g., `"OhnMUBpJHEfV"` for Name), not its label.

**What to grep for:**
```bash
grep -rn "nameKey\|xKey" src/
```

**What a violation looks like:**
```json
{ "nameKey": "organizations_name" }
```

**What correct looks like:**
```json
{ "nameKey": "OhnMUBpJHEfV" }
```

---

## Contract 5: BarChart with Breakdown Needs Single Time Period

**Invariant**: `breakdownBy` with a wide date range produces one row per (time × dimension), giving a sparse mess instead of grouped bars.

**What to grep for:**
```bash
grep -rn "breakdownBy" src/
# Check that breakdown queries use single-month date ranges
```

**What a violation looks like:**
```ts
// 6-month range with breakdownBy → 6 rows per org, sparse chart
{ breakdownBy: "OhnMUBpJHEfV", fromDate: sixMonthsAgo, toDate: now }
```

**What correct looks like:**
```ts
// Single month → one row per org, clean grouped bars
const prev = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - 1, 1));
const prevEnd = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1) - 1);
{ breakdownBy: "OhnMUBpJHEfV", fromDate: prev, toDate: prevEnd }
```

---

## Contract 6: Aggregation Semantics (SUM vs LATEST)

**Invariant**: Cumulative metrics (Created Tests, Applications, Active Orgs) must use LATEST. Event metrics (Test Executions, Users, Chat Conversations, LLM Cost) must use SUM. Using SUM on cumulative inflates ~2×. Using LATEST on event undercounts ~80%.

**What to grep for:**
```bash
grep -rn "aggregation\|queryMetricByNameOrg\|Latest" src/lib/
```

**Common metrics classified:**

| Metric | Type | Correct Query Function |
|--------|------|----------------------|
| Run Test Case Executions | EVENT | `queryMetricByNameOrg()` (SUM) |
| Chat conversations | EVENT | `queryMetricByNameOrg()` (SUM) |
| Users | EVENT | `queryMetricByNameOrgLatest()` (LATEST) † |
| Created tests | CUMULATIVE | `queryMetricByNameOrgLatest()` (LATEST) |
| LLM cost | EVENT | `queryMetricByNameOrg()` (SUM) |
| Active organizations | CUMULATIVE | `queryMetricByNameOrgLatest()` (LATEST) |

† Users is EVENT but uses LATEST to avoid inflation from re-counting across months.

**What a violation looks like:**
```ts
// Created Tests is CUMULATIVE — SUM inflates it 2×
const createdTests = await queryMetricByNameOrg("C-ocF-18qh-a", ...);
```

**What correct looks like:**
```ts
const createdTests = await queryMetricByNameOrgLatest("C-ocF-18qh-a", ...);
```

---

## Contract 7: Calendar Month vs Rolling Window

**Invariant**: For category breakdown charts, always use exact calendar month boundaries, not `now - 30 days`. A rolling 30-day window spans two calendar months, which with monthly grain and breakdownBy doubles every org's rows.

**What to grep for:**
```bash
grep -rn "thirtyDaysAgo\|30.*days\|month.*ago" src/
```

**What a violation looks like:**
```ts
const thirtyDaysAgo = new Date(now.getTime() - 30 * 24 * 60 * 60 * 1000);
{ fromDate: thirtyDaysAgo.toISOString(), toDate: now.toISOString() }
```

**What correct looks like:**
```ts
const prev = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - 1, 1));
const prevEnd = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1) - 1);
{ fromDate: prev.toISOString(), toDate: prevEnd.toISOString() }
```

---

## Contract 8: Easily Confused Metric Pairs

**What to grep for:**
```bash
grep -rn "aTsvX9AeUe0U\|4mtFdRJhn6Oj" src/
```

- `YmfvCv7qRSip` (Run Test Case Executions, excludes edit-view) vs `aTsvX9AeUe0U` (Total test executions, includes edit-view). **Always default to `YmfvCv7qRSip`** unless explicitly asking for totals.
- `4mtFdRJhn6Oj` (Churned customers, count) vs `EDySWPUYnk_F` (Logo Churn Rate) vs `1GBWTII7j78s` (Revenue Churn). Churned customers has dimensions and can be broken down. Rate metrics are scalar only.

---

## Contract 9: Prompt ↔ Resolver Coupling (Invariant #9)

**Invariant**: System prompt instructions and resolver output are tightly coupled. When the canonical resolver changes how it outputs data fields, the prompt adapter (in `proactive-insights.ts` or `churn-risk-insights.ts`) MUST be updated to match, and vice versa. This also applies to `slim-types.ts` adapters — if a field name changes in the resolver type, the slim adapter must follow.

**What to grep for:**
```bash
# When any resolver or AI adapter changes, check prompt + slim type alignment
grep -rn "composePrompt\|PromptConfig" src/lib/ai/prompt-template.ts
grep -rn "canonicalToPromptFormat\|canonicalToPayingPromptFormat" src/lib/proactive-insights.ts
grep -rn "toSlim" src/lib/ai/slim-types.ts
```

**What a violation looks like:**
```ts
// Resolver adds a new field to CanonicalPocData
testExecutionsTrend: [string, number][];

// Prompt adapter doesn't include it
canonicalToPromptFormat(data: CanonicalPocData) {
  // ... doesn't read testExecutionsTrend ...
}

// Slim adapter also misses it
toSlimPocCustomer(c: PocCustomer) {
  // ... no testExecutionsTrend mapping ...
}
```

**What correct looks like:**
```ts
// Resolver defines the field
testExecutionsTrend: [string, number][];

// Prompt adapter includes it
canonicalToPromptFormat(data: CanonicalPocData) {
  return {
    ...data,
    testExecutionsTrend: data.testExecutionsTrend,  // explicitly mapped
  };
}

// Slim adapter maps it (if slimInclude: true in field registry)
toSlimPocCustomer(c: PocCustomer) {
  return {
    trend: compressTrendToSummary(c.testExecutionsTrend),
  };
}
```

---

## Contract 10: `is_external` is User-Level, Not Org-Level

**Invariant**: The `is_external` dimension filters on individual users, not organizations. An org can have both internal and external users. `Customer type = Paying` is the org-level filter.

**What to grep for:**
```bash
grep -rn "is_external\|8KUg_2yZxHfU" src/
```

**What a violation looks like:**
```ts
// Treating is_external as org-level
filters: [{ dimensionId: "8KUg_2yZxHfU", filterValues: ["false"] }]  // filters users, not orgs
```

**What correct looks like:**
```ts
// Org-level = Customer type dimension
filters: [{ dimensionId: "yUzScpprVKFX", filterValues: ["Paying"] }]
```

---

## Contract 11: Registry Cross-Reference Integrity

**Invariant**: When multiple registries exist (field registry, lens registry, tab registry, MCP tool registry), all cross-references between them must resolve. A lens that lists field IDs must only reference fields that actually exist in the field registry. A tab registry that maps tab IDs to sections must use tab IDs that callers actually pass. A compose function that accepts a key must cover all keys in the source registry.

**What to grep for:**
```bash
# Find all registry files
grep -rn "REGISTRY\|_REGISTRY\|registry" src/lib/ --include="*.ts" -l
# Find cross-reference patterns: arrays of IDs that reference other registries
grep -rn "fields:\s*\[" src/lib/ --include="*.ts"
# Find compose/lookup functions that accept keys
grep -rn "composeLensBlock\|getSections\|getToolSections" src/lib/ --include="*.ts"
```

**What a violation looks like:**
```ts
// lens-registry.ts references field IDs that don't exist in field-registry.ts
{
  name: "engagement_failure",
  fields: ["engagement", "analystSignal"],  // neither field exists in FIELD_REGISTRY
}

// tab-registry.ts uses tab IDs that don't match what callers pass
// Caller passes "risk" but TAB_REGISTRY only has "churn-risk"
composeLensBlock("risk");  // returns empty or wrong result
```

**What correct looks like:**
```ts
// Every field ID in a lens entry exists as a key in the field registry
{
  name: "engagement_failure",
  fields: ["testExecutionsAnalysis", "weeklyTrend"],  // both exist in FIELD_REGISTRY
}

// Tab IDs are sourced from a shared constant, or all callers use registry keys
const TAB_IDS = ["poc", "paying", "churn-risk", "product-usage", "company-metrics"] as const;
composeLensBlock(TAB_IDS[2]);  // guaranteed valid
```

**How to verify:** For each registry file in the diff:
1. Extract all entry keys/IDs from that registry
2. Find all files that reference those keys (grep for the registry variable name)
3. In referencing files, check that every referenced ID actually exists in the source registry
4. For compose/lookup functions, verify that every key in the source registry is handled (no silent empty returns)
5. Check that MCP tool names in the tab registry have corresponding entries in the route dispatch Map

**Special case — `lookup_customer`**: This MCP tool has no tab entry by design (it operates on customer IDs, not tabs). If `lookup_customer` is absent from a tab registry, that's acceptable — but it must be documented as intentional, not an oversight.

**Auto-fixable?** No — removing or adding registry entries requires domain judgment about what the correct set should be.

---

## Structured Output Format

Return each contract violation in this exact format:

```
Finding: F{next-id}
File: path/to/file.ext:L{line}
Checklist: checks-contracts.md contract {1-11}
Description: {one-line description of the contract violation}
Snippet: {the violating code, 3-5 lines}
Fix hint: {what correct looks like, referencing the specific contract}
```

The coordinator handles classification — you only report findings.