# Doc Drift Checklist

Sub-agent job description for `@review`. Detect when Knowledge docs have drifted from the actual codebase. Return structured findings only.

## Why This Matters

This project has a 15+ file knowledge base that the AI agent depends on for correct decisions. When docs drift from code, the AI makes confidently wrong choices — worse than no docs at all.

## Scope

**Only check drift against these core Knowledge docs:**

- `Knowledge/development.md`
- `Knowledge/ai-layer.md`
- `Knowledge/infra.md`

Ignore all other Knowledge docs (`debugging.md`, `steep-api.md`, `Plans/*.md`, etc.) — these are reference material and their drift is low-impact noise.

## How to Use This File

1. Receive a list of changed files from the coordinator
2. For each changed file, check the file→doc mapping below
3. Verify referenced paths, line numbers, function names, and exported symbols still match
4. Check that doc-described behavior matches actual code behavior
5. Return each drift finding in the structured format

---

## File→Doc Mapping

When any of these production files change, check the corresponding **core** Knowledge docs:

| Production File | Knowledge Docs to Check | What to verify |
|----------------|------------------------|----------------|
| `src/lib/tab-configs.ts` | `development.md` | TAB_CONFIGS[] entries (5 tabs), date helpers (rangeToDate, effectiveRangeForTab) |
| `src/lib/query-resolver.ts` | `development.md` | identifyValueColumnName() — still used by some resolvers |
| `src/lib/chart-utils.ts` | `development.md` | CHART_TOOLTIP_STYLE, CHART_AXIS_STYLE — shared chart constants |
| `src/lib/constants.ts` | `development.md` | Dimension/metric IDs, date helpers, NANGO_PROVIDER_LABELS |
| `src/lib/utils.ts` | `development.md` | cn() utility, formatNumber() |
| `src/lib/signal-utils.ts` | `development.md` | Signal styling helpers (getSignalDotColor, getSignalBorderClasses, getSignalTextColor) |
| `src/lib/trend-utils.ts` | `development.md` | computeTrendAnalysis(), calculatePercentiles() (shared) |
| `src/lib/churn-risk-insights.ts` | `development.md` | generateChurnRiskInsightsFromCanonical() |
| `src/lib/ai-error-utils.ts` | `development.md` | classifyAiError(), logAiError(), tryRepairOutput() |
| `src/lib/proactive-insights.ts` | `development.md`, `ai-layer.md` | generateOrgInsights(), generatePayingOrgInsights(), cache helpers |
| `src/components/dashboard/*.tsx` | `development.md` | Component props, chart wrappers, stat-card, settings-modal, feature-adoption-table, ai-insights-banner |
| `src/app/(dashboard)/tabs/` | `development.md` | Tab components (main, product-usage, poc, paying, churn-risk), customer-accordion, tab-helpers |
| `src/app/(dashboard)/dashboard-content.tsx` | `development.md` | "use client" tab nav, header, settings modal, UserBadge. Receives userName prop |
| `src/app/(dashboard)/actions.ts` | `development.md` | Server actions: getCanonical*Data(), refreshAllDataWithProgress, get*Insights, getCustomerNotes, saveCustomerNote |
| `src/app/(dashboard)/layout.tsx` | `development.md` | Dynamic rendering export, maxDuration for LLM timeouts |
| `src/app/(dashboard)/page.tsx` | `development.md` | Server Component: auth(), wraps DashboardContent in SettingsProvider |
| `src/lib/server/dashboard-kv-cache.ts` | `development.md`, `infra.md` | KV key patterns, getCachedInsights(), setCachedInsights() (graceful no-op) |
| `src/lib/server/customer-notes.ts` | `development.md` | Customer notes DAL: getAllCustomerNotes, upsertCustomerNote (org-scoped, shared across users, Postgres-backed) |
| `src/lib/server/logger.ts` | `development.md` | Server-side logging |
| `src/lib/server/schema.ts` | `development.md` | Drizzle schema: users, accounts, sessions, user_settings, customer_notes |
| `src/lib/ai/field-registry.ts` | `ai-layer.md`, `development.md` | ★ 32 field descriptors, 5 derived views, tools, lenses, slim flags |
| `src/lib/ai/lens-registry.ts` | `ai-layer.md`, `development.md` | 14 lens definitions (momentum, outliers, adoption_gaps, risk_signals, etc.), composeLensBlock |
| `src/lib/ai/tab-registry.ts` | `ai-layer.md`, `development.md` | TAB_REGISTRY: per-tab metadata linking tabs → fields → MCP tools |
| `src/lib/ai/slim-types.ts` | `ai-layer.md`, `development.md` | Slim/canonical type adapters for token-efficient prompt serialization |
| `src/lib/ai/compress-trend.ts` | `ai-layer.md`, `development.md` | compressTrendToSummary(), compressTrendFromRaw() — trend → TrendSummary |
| `src/lib/ai/prompt-template.ts` | `ai-layer.md`, `development.md` | composePrompt(), PromptConfig, 4 configs (POC/PAYING/CHURN/CHURN_SLIM) |
| `src/lib/ai/eval/` | `ai-layer.md` | Eval types, metrics (scoreSummaryQuality), harness (runEval), dataset, baseline |
| `src/lib/resolvers/types.ts` | `development.md` | All canonical types (CanonicalPocData, CanonicalPayingData, etc.), ok/snapshotAt envelope |
| `src/lib/resolvers/canonical-cache.ts` | `development.md`, `infra.md` | getCanonicalData<T>(), setCanonicalData<T>(), deleteCanonicalData(), invalidatePayingCascade(), CANONICAL_KEYS, INSIGHT_KEYS, DEFAULT_TTL_SECONDS |
| `src/lib/resolvers/mcp-serializer.ts` | `development.md` | serializeForMcp<T>() — adds _context/_fieldGuide at serve time |
| `src/lib/resolvers/company-metrics-resolver.ts` | `development.md` | resolveCompanyMetrics() → CanonicalCompanyMetrics (10 parallel queries) |
| `src/lib/resolvers/product-usage-resolver.ts` | `development.md` | resolveProductUsage() → CanonicalProductUsage (10 parallel queries) |
| `src/lib/resolvers/poc-resolver.ts` | `development.md` | resolvePocCustomers() → CanonicalPocData (multi-step: org discovery → per-org → pass rate → trends → integrations) |
| `src/lib/resolvers/paying-resolver.ts` | `development.md` | resolvePayingCustomers() → CanonicalPayingData (multi-step: org discovery → per-org → trends → integrations) |
| `src/lib/resolvers/churn-resolver.ts` | `development.md` | filterAtRiskCustomers() → AtRiskCustomer[] (pure local filter, no API calls) |
| `src/lib/resolvers/shared/aggregation.ts` | `development.md` | cumulativeToDelta(), computePOCPhase(), computeEngagementType(), calculatePassRate() |
| `src/lib/resolvers/shared/formatting.ts` | `development.md` | formatCurrency(), formatPercent(), buildResultsString(), formatNumberWithUnit() |
| `src/lib/resolvers/shared/nango-integrations.ts` | `development.md` | fetchOrgIntegrations() — dual-breakdown query (org × provider) |
| `src/lib/resolvers/shared/signal-helpers.ts` | `development.md` | buildSignalCard(), buildSignalCardFromMaps() |
| `src/lib/resolvers/shared/steep-query-helpers.ts` | `development.md` | queryMetricByNameOrg(), queryMetricByNameOrgLatest(), queryMetricByNameOrgMonthly() |
| `src/lib/resolvers/shared/time-window.ts` | `development.md` | Re-exports rangeToDate(), effectiveRangeForTab() from tab-configs; sumAllMonths(), sumLastNMonths(), latestMonth(), currentVsPrevious() |
| `src/lib/resolvers/shared/trend-analysis.ts` | `development.md` | Re-exports from ~/lib/trend-utils |
| `src/lib/ai-models.ts` | `ai-layer.md`, `infra.md` | ANALYST_MODELS: Gemini 3.1 FL (default), GLM-5.1 (fallback); createProviderRegistry + createAnalystModel() |
| `src/app/api/mcp/route.ts` | `ai-layer.md` | MCP JSON-RPC: 5 tools (get_poc_customers, get_paying_customers, get_product_usage, get_company_metrics, lookup_customer) |
| `src/lib/server/steep-client.ts` | `infra.md`, `development.md` | SteepClient: listMetrics, queryMetric (semaphore=6, 15s timeout) |
| `src/auth.ts`, `src/proxy.ts` | `development.md` | Auth.js v5 — @qa.tech domain enforcement; Route protection (Next.js 16 middleware — NOT middleware.ts) |
| `src/lib/mcp/tools.ts` | `ai-layer.md`, `development.md` | TOOLS array (5 MCP tool definitions), shared by mcp route + health endpoint |
| `src/app/api/mcp-health/route.ts` | `development.md` | MCP health check: KV liveness + TOOLS array status |

When a core Knowledge doc changes (rare in CI, common locally), check the reverse: do the described paths/functions still exist?

---

## Grep Patterns for Drift Detection

### Stale file paths
```bash
# Find all file paths mentioned in core Knowledge docs only
grep -rn "src/" Knowledge/development.md Knowledge/ai-layer.md Knowledge/infra.md
# Verify each referenced path still exists
```

### Stale function names
```bash
# Find function names mentioned in core docs
grep -rn "function\|const.*=(" Knowledge/development.md Knowledge/ai-layer.md Knowledge/infra.md | grep -v "```"
# Verify functions still exist with same signatures
```

---

## What Drift Looks Like

### Line number drift
```markdown
<!-- Doc says: -->
- **File**: `src/lib/query-resolver.ts:45-60`

<!-- But the function actually moved to line 52-70 after recent changes -->
```

### Function signature drift
```markdown
<!-- Doc says: -->
composeMcpContext(toolName, overrides, customerType?)

<!-- But the actual function now requires a 4th parameter: composeMcpContext(toolName, overrides, customerType?, tabId?) -->
```

### Behavioral drift
```markdown
<!-- Doc says: -->
`formatNumber` handles null → "—"

<!-- But the function was changed to return "N/A" for null values -->
```

---

## Structured Output Format

Return each drift finding in this exact format:

```
Finding: F{next-id}
File: Knowledge/{doc-name}.md:L{line}
Checklist: checks-doc-drift.md
Description: {what drifted: stale path, line number, function name, behavior description}
Snippet: {the doc section that's stale, 3-5 lines}
Fix hint: {what the doc should say, referencing the actual current code state}
```

The coordinator handles classification — you only report findings.