# AI Pipeline Contract Checklist

Sub-agent job description for `@review`. Detect AI pipeline contract violations that the generic `checks-contracts.md` doesn't cover. These are the most dangerous AI bugs — they cause silent empty prompts, missing trend data, or stale insights with no error message.

## Why This Matters

The Steep Dashboard AI analyst pipeline has six registries that cross-reference each other:
1. **FIELD_REGISTRY** (`field-registry.ts`) — 32 field descriptors, single source of truth
2. **LENS_REGISTRY** (`lens-registry.ts`) — 14 lens definitions with field references
3. **TAB_REGISTRY** (`tab-registry.ts`) — 5 tab entries mapping tabs to sections/tools/lenses
4. **PromptConfig** (`prompt-template.ts`) — 4 config objects for `composePrompt()`
5. **Slim adapters** (`slim-types.ts`) — TrendSummary + slim customer types
6. **INSIGHT_KEYS** (`canonical-cache.ts`) — 3 KV keys written by generation functions

A mismatch between any two registries causes silent failure: empty prompt sections, missing fields in MCP responses, or insight generation that silently writes to the wrong key. TypeScript can't catch these because the registries are `Record<string, ...>` and the cross-references are string arrays.

## How to Use This File

1. Receive a list of changed files from the coordinator
2. Determine which registry layer(s) the file touches
3. Check the corresponding cross-references below
4. Return each contract violation in the structured format

---

## Contract P1: Lens → Field Registry Integrity

**Invariant**: Every field ID in a lens entry's `fields` array must exist as a key in `FIELD_REGISTRY`.

**What to grep for:**
```bash
# Extract all field IDs referenced by lenses
grep -oP 'fields:\s*\[([^\]]*)\]' src/lib/ai/lens-registry.ts | tr ',' '\n' | sed 's/[" \t]//g' | sort -u

# Extract all FIELD_REGISTRY keys (the object keys at top level)
grep -oP '^\s{2}\w+(?=:)' src/lib/ai/field-registry.ts | sed 's/ //g' | sort -u

# Diff the two sets — any field in lenses but not in registry is a violation
```

**What a violation looks like:**
```ts
// lens-registry.ts
momentum: {
  name: "momentum",
  fields: [
    "testExecutions",
    "testsCreated",
    "testExecutionsAnalysis",
    "createdTestsAnalysis",
    "weeklyTrend",         // ← does NOT exist in FIELD_REGISTRY
  ],
  ...
}

// field-registry.ts has no "weeklyTrend" entry
```

**What correct looks like:**
```ts
// lens-registry.ts
momentum: {
  name: "momentum",
  fields: [
    "testExecutions",
    "testsCreated",
    "testExecutionsAnalysis",
    "createdTestsAnalysis",   // all four exist in FIELD_REGISTRY
  ],
  ...
}
```

**How to verify:**
1. Extract all field IDs from every lens's `fields` array in `lens-registry.ts`
2. For each field ID, check that `FIELD_REGISTRY` in `field-registry.ts` has a matching top-level key
3. Note: `validateRegistryIntegrity()` in `field-registry.ts` already checks this bidirectionally — run it and check its return value for errors

**Auto-fixable?** No — removing a field reference from a lens changes the AI's analysis behavior; adding one requires understanding what the field means to the LLM.

---

## Contract P2: Tab Registry → Prompt Config Coverage

**Invariant**: Every tab in `TAB_REGISTRY` with `hasAnalyst: true` must have a corresponding `PromptConfig` in `prompt-template.ts`. If `TAB_REGISTRY` has N analyst tabs and `composePrompt()` has M configs, then M ≥ N.

**What to grep for:**
```bash
# Find all analyst tabs
grep -n "hasAnalyst: true" src/lib/ai/tab-registry.ts

# Find all PromptConfig exports
grep -n "PromptConfig\b" src/lib/ai/prompt-template.ts | grep "export const"

# Verify each analyst tab's analystId has a config that references it via tabId
```

**What a violation looks like:**
```ts
// tab-registry.ts — new analyst tab added
{
  id: "expansion",
  analystId: "expansion",
  label: "Expansion Opportunities",
  hasAnalyst: true,       // ← claims analyst support
  lenses: [...],
  sections: [...],
  ...
}

// prompt-template.ts — no EXPANSION_CONFIG exists
// Only POC_CONFIG, PAYING_CONFIG, CHURN_CONFIG, CHURN_SLIM_CONFIG
```

**What correct looks like:**
```ts
// tab-registry.ts
{
  id: "risk-of-churn",
  analystId: "risk",
  hasAnalyst: true,
  ...
}

// prompt-template.ts
export const CHURN_CONFIG: PromptConfig = {
  tabId: "risk",           // ← matches analystId
  role: "...",
  ...
};
export const CHURN_SLIM_CONFIG: PromptConfig = {
  ...CHURN_CONFIG,
  dataHeader: "...",       // variant config — both map to "risk"
};
```

**How to verify:**
1. List all `TAB_REGISTRY` entries where `hasAnalyst === true` — collect their `analystId` values
2. List all exported `PromptConfig` objects in `prompt-template.ts` — collect their `tabId` values
3. Every `analystId` from step 1 must appear at least once in step 2
4. Extra configs (like `CHURN_SLIM_CONFIG` for the same tab) are fine — multiple configs per tab is valid

**Auto-fixable?** No — a missing config requires writing a new prompt with domain-specific role text, signal types, and output format.

---

## Contract P3: Field Registry `slimInclude` Completeness

**Invariant**: Every field referenced by any lens must have `slimInclude: true` in `FIELD_REGISTRY` (or be explicitly excluded with a comment explaining why). A field referenced by a lens but excluded from slim format silently produces empty content in the prompt when slim mode is active.

**What to grep for:**
```bash
# Get all lens-referenced field IDs
grep -oP 'fields:\s*\[([^\]]*)\]' src/lib/ai/lens-registry.ts | tr ',' '\n' | sed 's/[" \t]//g' | sort -u

# For each, check slimInclude in field-registry.ts
# Example check for "testExecutionsAnalysis":
grep -A20 'testExecutionsAnalysis:' src/lib/ai/field-registry.ts | grep slimInclude
```

**What a violation looks like:**
```ts
// lens-registry.ts — urgency lens references testExecutionsAnalysis
urgency: {
  fields: ["testExecutions", "testExecutionsAnalysis"],
  ...
}

// field-registry.ts — testExecutionsAnalysis has slimInclude: false
testExecutionsAnalysis: {
  ...
  slimInclude: false,   // ← lens says "use this" but slim format won't include it
}
```

**What correct looks like:**
```ts
// field-registry.ts
testExecutionsAnalysis: {
  ...
  slimInclude: true,    // ← lens-referenced field available in slim prompts
}
```

**How to verify:**
1. Extract the union of all field IDs from all lens `fields` arrays in `lens-registry.ts`
2. For each field, read its `slimInclude` value in `field-registry.ts`
3. If `slimInclude: false`, verify there is an inline comment explaining the exclusion (e.g., `// excluded: not used in slim prompts because ...`)
4. Focus on fields used by lenses in tabs that support slim format (poc, paying-customers, risk)

**Auto-fixable?** Yes — add `slimInclude: true` to the field descriptor. Only do this if the field's data can be meaningfully serialized for the LLM in slim mode. If the field is a complex object that has no slim adapter, the fix is to create the adapter first (see Contract P4).

---

## Contract P4: Slim Type Adapter ↔ Field Registry Alignment

**Invariant**: Every field with `slimInclude: true` in `FIELD_REGISTRY` must have a corresponding adapter that serializes it in the slim prompt format. The adapter must produce output compatible with the field's documented type.

**What to grep for:**
```bash
# Find all slimInclude: true fields
grep -B20 "slimInclude: true" src/lib/ai/field-registry.ts | grep -oP '^\s{2}(\w+)(?=:)' | sort -u

# Find slim type definitions
grep -n "interface Slim" src/lib/ai/slim-types.ts

# Find slim adapter/serializer functions in proactive-insights.ts
grep -n "canonicalToSlim" src/lib/proactive-insights.ts

# Check that each slimInclude field appears in the slim adapter output
grep -n "TrendSummary" src/lib/ai/slim-types.ts
```

**What a violation looks like:**
```ts
// field-registry.ts — llmCostAnalysis has slimInclude: true
llmCostAnalysis: {
  ...
  slimInclude: true,
}

// slim-types.ts — SlimPayingCustomer has no llmCostAnalysis field
// proactive-insights.ts — canonicalToSlimPayingPromptFormat() never writes llmCostAnalysis
export interface SlimPayingCustomer {
  ...
  llmCost: number;
  // ← no llmCostAnalysis — field silently dropped in slim mode
}
```

**What correct looks like:**
```ts
// field-registry.ts
testExecutions: {
  ...
  slimInclude: true,
}

// slim-types.ts — SlimPocCustomer includes testExecutions
export interface SlimPocCustomer {
  testExecutions: number;  // ← present in slim type
  ...
}

// proactive-insights.ts — canonicalToSlimPromptFormat() serializes it
export function canonicalToSlimPromptFormat(...) {
  ...
  testExecutions: c.testExecutions,  // ← serialized
}
```

**How to verify:**
1. List all fields where `slimInclude: true` in `field-registry.ts`
2. For each slim interface (`SlimPocCustomer`, `SlimPayingCustomer`, `SlimAtRiskCustomer`) in `slim-types.ts`, check that the relevant fields are present
3. For each slim adapter function (`canonicalToSlimPromptFormat`, `canonicalToSlimPayingPromptFormat`, `canonicalToSlimChurnPromptFormat`) in `proactive-insights.ts` / `churn-risk-insights.ts`, verify the field is actually written to the output object
4. Pay special attention to `TrendSummary` fields — these replace raw arrays + `TrendAnalysis` objects and must be produced by `compressTrendToSummary()` or `compressTrendFromRaw()`

**Auto-fixable?** No — adding a field to a slim type and adapter requires understanding the canonical data shape and deciding the correct serialization.

---

## Contract P5: MCP Tool → Tab Registry Section Key Integrity

**Invariant**: Every MCP tool name in `TAB_REGISTRY`'s entries must have a corresponding handler in the MCP route dispatch Map. The `lookup_customer` tool is exempt — it operates on customer IDs, not tabs, and is handled as a special case.

**What to grep for:**
```bash
# Extract tool names from TAB_REGISTRY
grep -oP 'toolName:\s*"[^"]*"' src/lib/ai/tab-registry.ts | sed 's/toolName:\s*"//;s/"//'

# Extract handler mappings from route.ts
grep -oP '\["[^"]*"' src/app/api/mcp/route.ts | sed 's/\["//;s/"//'

# Verify every toolName appears in HANDLERS Map
```

**What a violation looks like:**
```ts
// tab-registry.ts — new tab added with tool
{
  toolName: "get_churn_risk",
  mcpExposed: false,
  ...
}

// route.ts — HANDLERS Map missing get_churn_risk
const HANDLERS = new Map<string, HandlerFn>([
  ["get_poc_customers", handlePocCustomers],
  ["get_paying_customers", handlePayingCustomers],
  ["get_product_usage", handleProductUsage],
  ["get_company_metrics", handleCompanyMetrics],
  ["lookup_customer", handleLookupCustomer],
  // ← no get_churn_risk handler
]);
```

**What correct looks like:**
```ts
// tab-registry.ts
{
  toolName: "get_product_usage",
  mcpExposed: true,
  ...
}

// route.ts
const HANDLERS = new Map<string, HandlerFn>([
  ...
  ["get_product_usage", handleProductUsage],   // ← present
  ...
]);
```

**How to verify:**
1. Extract every `toolName` from `TAB_REGISTRY` in `tab-registry.ts`
2. Extract every key from the `HANDLERS` Map in `src/app/api/mcp/route.ts`
3. Every `toolName` must appear as a key in `HANDLERS`
4. Exception: tools with `mcpExposed: false` (like `get_churn_risk`) still need a handler if they're dispatched programmatically (churn is analyst-only, but verify the intent)
5. Cross-check: `TOOLS` array in `src/lib/mcp/tools.ts` should also contain every `toolName` from `TAB_REGISTRY`

**Auto-fixable?** No — adding a handler requires writing the data-fetching and serialization logic for the new tool.

---

## Contract P6: Compress Trend ↔ TrendAnalysis Shape Consistency

**Invariant**: `TrendSummary` (compressed) must include `stalling` boolean computed from full data. If `compress-trend.ts` changes its output shape, `slim-types.ts` adapters and `prompt-template.ts` configs must be updated in lockstep.

**What to grep for:**
```bash
# Get TrendSummary interface fields
grep -A20 "interface TrendSummary" src/lib/ai/slim-types.ts

# Get compressTrendToSummary return fields
grep -A30 "return {" src/lib/ai/compress-trend.ts

# Check slim adapter functions reference TrendSummary fields correctly
grep -n "TrendSummary" src/lib/proactive-insights.ts src/lib/churn-risk-insights.ts
```

**What a violation looks like:**
```ts
// compress-trend.ts — adds a new field
return {
  latestWeek,
  previousWeek,
  week3,
  windowStartWeek,
  direction,
  wowChange,
  trend4WPct,
  stalling,
  volatility,       // ← NEW field added
  analysis,
};

// slim-types.ts — TrendSummary interface missing the field
export interface TrendSummary {
  latestWeek: number;
  ...
  stalling: boolean;
  analysis: string;
  // ← no volatility field — TypeScript error or silent data loss
}
```

**What correct looks like:**
```ts
// compress-trend.ts return shape
return {
  latestWeek,
  previousWeek,
  week3,
  windowStartWeek,
  direction,
  wowChange,
  trend4WPct,
  stalling,
  analysis,
};

// slim-types.ts TrendSummary — all fields match
export interface TrendSummary {
  latestWeek: number;
  previousWeek: number;
  week3: number;
  windowStartWeek: number;
  direction: "accelerating" | "growing" | "stable" | "declining" | "plummeting";
  wowChange: number;
  trend4WPct: number;
  stalling: boolean;
  analysis: string;
}
```

**How to verify:**
1. Read `compressTrendToSummary()` return statement in `compress-trend.ts`
2. Read `TrendSummary` interface in `slim-types.ts`
3. Every field in the return object must have a corresponding property in the interface
4. Check that the `direction` union type in `TrendSummary` matches what `TrendAnalysis.direction` produces (imported from `trend-utils`)
5. Verify `compressTrendFromRaw()` produces the same shape (it delegates to `compressTrendToSummary()` so should stay in sync)
6. If `stalling` computation logic changes, verify it's still a boolean and the prompt's `_digestContext.formatNotes` still describes the field accurately

**Auto-fixable?** No — changing the compression output shape has downstream effects on token budgets, prompt behavior, and any consumers of TrendSummary.

---

## Contract P7: Insight Cache Key → Generation Function Pairing

**Invariant**: Every key in `INSIGHT_KEYS` must have exactly one generation function that writes to it. Every generation function must write to exactly one `INSIGHT_KEY`.

**What to grep for:**
```bash
# Get all INSIGHT_KEYS
grep -A5 "export const INSIGHT_KEYS" src/lib/resolvers/canonical-cache.ts

# Find all setCachedInsights calls that use INSIGHT_KEYS
grep -n "setCachedInsights" src/lib/proactive-insights.ts src/lib/churn-risk-insights.ts

# Find all generateAndCache* functions
grep -n "generateAndCache" src/lib/proactive-insights.ts src/lib/churn-risk-insights.ts
```

**What a violation looks like:**
```ts
// canonical-cache.ts — key defined
export const INSIGHT_KEYS = {
  poc: "ai:insights:poc",
  paying: "ai:insights:paying",
  churnRisk: "ai:insights:churn-risk",
  expansion: "ai:insights:expansion",   // ← NEW key added
} as const;

// But no generateAndCache* function writes to INSIGHT_KEYS.expansion
// Key will remain empty forever — insights never generated
```

Or the inverse:
```ts
// Two functions write to the same key
// proactive-insights.ts
await setCachedInsights(INSIGHT_KEYS.paying, insights, ...);

// churn-risk-insights.ts
await setCachedInsights(INSIGHT_KEYS.paying, otherInsights, ...);
// ← paying insights overwritten by churn data!
```

**What correct looks like:**
```ts
// canonical-cache.ts
export const INSIGHT_KEYS = {
  poc: "ai:insights:poc",
  paying: "ai:insights:paying",
  churnRisk: "ai:insights:churn-risk",
} as const;

// proactive-insights.ts — generateAndCacheInsightsFromCanonical()
await setCachedInsights(INSIGHT_KEYS.poc, insights, ...);          // 1:1

// proactive-insights.ts — generateAndCachePayingInsightsFromCanonical()
await setCachedInsights(INSIGHT_KEYS.paying, insights, ...);       // 1:1

// churn-risk-insights.ts — generateAndCacheChurnInsightsFromCanonical()
await setCachedInsights(INSIGHT_KEYS.churnRisk, insights, ...);    // 1:1
```

**How to verify:**
1. Extract all keys from `INSIGHT_KEYS` in `canonical-cache.ts`
2. For each key, grep for `setCachedInsights(INSIGHT_KEYS.<key>)` across the codebase
3. Verify exactly one `generateAndCache*` function writes to each key
4. Verify each `generateAndCache*` function writes to exactly one key
5. Check that `refreshAllDataWithProgress()` and `regenerateAllInsightsWithProgress()` in `actions.ts` call the generation function for every key
6. Check that invalidation functions (like `invalidatePayingCascade()`) delete the correct dependent keys

**Auto-fixable?** No — wiring a new key to a generation function requires understanding the data flow and cache invalidation cascade.

---

## Contract P8: Prompt Template `composePrompt()` — No Raw String Templates

**Invariant**: New tabs must use `composePrompt()` with a `PromptConfig` object, never hand-written string templates. All prompt construction must go through the centralized `composePrompt()` function to ensure consistent formatting (role → context → lenses → signals → output format → data).

**What to grep for:**
```bash
# Find all composePrompt calls — these are correct
grep -n "composePrompt(" src/lib/proactive-insights.ts src/lib/churn-risk-insights.ts

# Find raw string concatenation in prompt-related files — potential violations
grep -n '\.join.*\\n' src/lib/proactive-insights.ts src/lib/churn-risk-insights.ts

# Find multi-line template literals used as prompts (not just type definitions)
grep -Pn 'build\w+Prompt.*=.*\[|build\w+Prompt.*=.*`' src/lib/proactive-insights.ts src/lib/churn-risk-insights.ts

# Find any function that constructs a prompt without calling composePrompt
grep -Pn 'function build\w+Prompt' src/lib/proactive-insights.ts src/lib/churn-risk-insights.ts
```

**What a violation looks like:**
```ts
// New function that builds a prompt manually instead of using composePrompt()
function buildExpansionPrompt(data: ExpansionData): string {
  return `You are a senior analyst at QA.tech...

═══════════════════════════════════════════════════════════════════════════════
FIVE ANALYSIS LENSES
═══════════════════════════════════════════════════════════════════════════════

1. GROWTH POTENTIAL...
2. ...

${JSON.stringify(data, null, 2)}`;
  // ← hand-written template, no composePrompt(), no PromptConfig
}
```

**What correct looks like:**
```ts
// prompt-template.ts — config object
export const EXPANSION_CONFIG: PromptConfig = {
  tabId: "expansion",
  role: "You are a senior analyst at QA.tech reviewing expansion opportunities.",
  signalBlock: "...",
  outputBlock: "...",
};

// proactive-insights.ts or new file — uses composePrompt()
function buildExpansionPrompt(data: ExpansionData): string {
  const formatted = formatExpansionDataForPrompt(data);
  return composePrompt(EXPANSION_CONFIG, JSON.stringify(formatted, null, 2));
}
```

**How to verify:**
1. Check that every `build*Prompt*()` function delegates to `composePrompt()` rather than building strings manually
2. Verify each `composePrompt()` call is paired with a named `PromptConfig` export (not an inline object)
3. The only acceptable non-`composePrompt` pattern is `formatDataForPrompt()` which produces the JSON data object — that's the data, not the prompt wrapper
4. Historical exception: the original `buildAnalystPrompt()` and `buildPayingAnalystPrompt()` in `proactive-insights.ts` are thin wrappers that delegate to `composePrompt()` — verify they don't add hand-written blocks outside the config

**Auto-fixable?** No — converting a hand-written template to a `PromptConfig` requires decomposing the string into structured blocks (role, signalBlock, outputBlock, etc.).

---

## Structured Output Format

Return each contract violation in this exact format:

```
Finding: F{next-id}
File: path/to/file.ext:L{line}
Checklist: checks-ai-pipeline.md contract P{1-8}
Description: {one-line description of the contract violation}
Snippet: {the violating code, 3-5 lines}
Fix hint: {what correct looks like, referencing the specific contract}
```

The coordinator handles classification — you only report findings.
