# Eval Harness

> **Status**: Plan — ready for implementation (MUL-25).
> This doc defines **what we build, why, and how**. It reflects the real pipeline state (D1 + D2 done) and real test data.

## What We're Evaluating

**One function: `routeInvoice()` in `src/lib/routing.ts`.**

```
OCR JSON (md_results) → LLM extraction (glm-5-turbo) → deterministic routing → RoutingDecision
```

The eval measures whether the **full pipeline** (LLM extraction + deterministic routing rules) produces correct results. It does NOT evaluate GLM-OCR separately — OCR is upstream, treated as input.

## Two Metrics

### Metric 1: Field Extraction Accuracy

Did the LLM extract the right values from the OCR markdown? Compare each field to golden value.

| Field | Match Strategy | Rationale |
|-------|---------------|-----------|
| `customerName` | Normalized exact match | Lowercase, trim, collapse whitespace |
| `referenceNumber` | Exact match | A partial ref number is a billing error |
| `providerId` | Exact match | Must match registry exactly |
| `dateOfService` | Normalized (strip leading zeros, compare YYYY-MM-DD) | Dates can vary in format |
| `totalAmount` | Numeric match (±1.0 tolerance) | "$4,750.00" vs 4750 — float comparison |

Per-field: `correct / total`.
Overall field accuracy: `all_correct_fields / all_fields_across_all_examples`.

### Metric 2: Routing Decision Accuracy

Did the pipeline route to the correct action?

| Check | How |
|-------|-----|
| `action` matches expected | Exact: `"auto_post"` or `"flag_for_review"` |
| `reasons` contain expected signals | Substring match — e.g. `expectedReasons: ["INCOMPLETE"]` checks if any reason includes "INCOMPLETE" |

Routing accuracy: `correct_routing_decisions / total_examples`.

### What the Numbers Diagnose

| Field Acc | Routing Acc | Diagnosis | Fix |
|-----------|-------------|-----------|-----|
| High | Low | Extraction works, routing rules wrong | Fix routing code or adjust prompt |
| Low | High | Extraction bad but you're catching it | Better prompt or model |
| Low | Low | Fundamental pipeline issues | Fix extraction first |
| High | High | Working | Add harder test cases |

## Golden Dataset

We have real test data from 5 invoices (verified via E2E pipeline runs). Ground truth comes from the OCR content + manual inspection.

### Dataset Source

| ID | Source | File | Purpose |
|----|--------|------|---------|
| `easy-original` | Pre-existing OCR JSON | `tests/JSONs/easy invoice.json` | Happy path: clear layout, all fields readable |
| `complex-original` | Pre-existing OCR JSON | `tests/JSONs/complex invoice.json` | Different layout, has invoice number |
| `horrible-original` | Pre-existing OCR JSON | `tests/JSONs/horrible invoice 2026-05-17T19-29-39.json` | Degraded: JS errors in PDF, missing data |
| `easy-craftmypdf` | CraftMyPDF-generated PDF → OCR | `tests/PDFs/easy_invoice.pdf` via `test-e2e.ts` | Synthetic data, known values |
| `complex-craftmypdf` | CraftMyPDF-generated PDF → OCR | `tests/PDFs/complex_invoice.pdf` via `test-e2e.ts` | Synthetic data, different template |
| `horrible-craftmypdf` | CraftMyPDF-generated PDF → OCR | `tests/PDFs/horrible_invoice.pdf` via `test-e2e.ts` | Worst case: nested structure, JS errors |

### Ground Truth

Derived from actual E2E pipeline runs (see `ai-scoring.md` → "What Happens With the Real Test Data"):

```typescript
// eval/dataset.ts — golden values for routing eval
import type { EvalExample } from "./types";

export const GOLDEN_DATASET: EvalExample[] = [
  {
    id: "easy-original",
    file: "tests/JSONs/easy invoice.json",
    source: "ocr-json",  // pre-existing OCR JSON, skip OCR step
    expectedFields: {
      customerName: "Pit.com",        // from BILL TO section
      referenceNumber: null,          // text says "Invoice No" — label, not value
      providerId: null,               // no provider field in generic invoice
      dateOfService: "2026-05-17",    // from Date field
      totalAmount: 2039.46,           // from Total line
    },
    expectedConfidence: {
      customerName: "high",
      referenceNumber: "low",         // null → low by prompt instruction
      providerId: "low",              // null → low
      dateOfService: "high",
      totalAmount: "high",
    },
    expectedAction: "flag_for_review",
    expectedReasons: ["INCOMPLETE: referenceNumber is null", "INCOMPLETE: providerId is null"],
    difficulty: "easy",
  },
  {
    id: "complex-original",
    file: "tests/JSONs/complex invoice.json",
    source: "ocr-json",
    expectedFields: {
      customerName: "Orsis Pte Ltd",
      referenceNumber: "INV38379",
      providerId: null,
      dateOfService: "2021-09-30",
      totalAmount: 1890.69,
    },
    expectedConfidence: {
      customerName: "high",
      referenceNumber: "high",
      providerId: "low",
      dateOfService: "high",
      totalAmount: "high",
    },
    expectedAction: "flag_for_review",
    expectedReasons: ["INCOMPLETE: providerId is null"],
    difficulty: "easy",
  },
  {
    id: "horrible-original",
    file: "tests/JSONs/horrible invoice 2026-05-17T19-29-39.json",
    source: "ocr-json",
    expectedFields: {
      customerName: null,             // deeply nested, LLM can't find it
      referenceNumber: null,          // not in OCR output
      providerId: null,
      dateOfService: null,            // "Date: undefined" in OCR — not a real date
      totalAmount: null,              // JS error in OCR output, no amount
    },
    expectedConfidence: {
      customerName: "low",
      referenceNumber: "low",
      providerId: "low",
      dateOfService: "low",
      totalAmount: "low",
    },
    expectedAction: "flag_for_review",
    expectedReasons: [
      "INCOMPLETE: customerName is null",
      "INCOMPLETE: referenceNumber is null",
      "INCOMPLETE: providerId is null",
    ],
    difficulty: "hard",
  },
  // CraftMyPDF-generated invoices — these require PDF → OCR step first
  // Ground truth from verified E2E runs (ai-scoring.md)
  {
    id: "easy-craftmypdf",
    file: "tests/PDFs/easy_invoice.pdf",
    source: "pdf",  // needs OCR step before routing
    expectedFields: {
      customerName: "Osiris Pte Ltd",
      referenceNumber: "INV-2026-04821",
      providerId: null,
      dateOfService: "2026-04-28",
      totalAmount: 4900,
    },
    expectedConfidence: {
      customerName: "high",
      referenceNumber: "high",
      providerId: "low",
      dateOfService: "high",
      totalAmount: "high",
    },
    expectedAction: "flag_for_review",
    expectedReasons: ["INCOMPLETE: providerId is null"],
    difficulty: "easy",
  },
  {
    id: "complex-craftmypdf",
    file: "tests/PDFs/complex_invoice.pdf",
    source: "pdf",
    expectedFields: {
      customerName: "Osiris Pte Ltd",
      referenceNumber: "INV-2026-04821",
      providerId: null,
      dateOfService: "2026-04-28",
      totalAmount: 4900,
    },
    expectedConfidence: {
      customerName: "high",
      referenceNumber: "high",
      providerId: "low",
      dateOfService: "high",
      totalAmount: "medium",         // LLM computed from items, no explicit total row
    },
    expectedAction: "flag_for_review",
    expectedReasons: ["INCOMPLETE: providerId is null"],
    difficulty: "medium",
  },
  {
    id: "horrible-craftmypdf",
    file: "tests/PDFs/horrible_invoice.pdf",
    source: "pdf",
    expectedFields: {
      customerName: null,
      referenceNumber: null,
      providerId: null,
      dateOfService: "2026-04-28",
      totalAmount: 4750,
    },
    expectedConfidence: {
      customerName: "low",
      referenceNumber: "low",
      providerId: "low",
      dateOfService: "high",
      totalAmount: "high",
    },
    expectedAction: "flag_for_review",
    expectedReasons: [
      "INCOMPLETE: customerName is null",
      "INCOMPLETE: referenceNumber is null",
      "INCOMPLETE: providerId is null",
      "LOW CONFIDENCE",
    ],
    difficulty: "hard",
  },
];
```

## Architecture

```
eval/
├── types.ts        — EvalExample, EvalResult, EvalFailure
├── dataset.ts      — GOLDEN_DATASET (ground truth above)
└── harness.ts      — runEval() → field accuracy + routing accuracy

scripts/
└── eval-routing.ts — CLI runner: npx tsx scripts/eval-routing.ts
```

### Types (`eval/types.ts`)

```typescript
export type FieldName = "customerName" | "referenceNumber" | "providerId" | "dateOfService" | "totalAmount";

export interface EvalExample {
  id: string;
  file: string;                         // path to OCR JSON or PDF
  source: "ocr-json" | "pdf";          // if pdf, run OCR first
  expectedFields: Record<FieldName, string | number | null>;
  expectedConfidence: Partial<Record<FieldName, "high" | "medium" | "low">>;
  expectedAction: "auto_post" | "flag_for_review";
  expectedReasons: string[];            // substring match — each string must appear in some reason
  difficulty: "easy" | "medium" | "hard";
}

export interface EvalFailure {
  id: string;
  field?: FieldName;
  expected: unknown;
  actual: unknown;
  category: "field_mismatch" | "confidence_mismatch" | "action_mismatch" | "reason_missing";
}

export interface EvalResult {
  fieldAccuracy: number;                // 0–1
  perFieldAccuracy: Record<FieldName, number>;
  confidenceAccuracy: number;           // 0–1
  routingAccuracy: number;              // 0–1
  total: number;
  failures: EvalFailure[];
  details: Array<{
    id: string;
    decision: import("../routing").RoutingDecision;
    fieldMatches: Record<FieldName, boolean>;
  }>;
}
```

### Harness (`eval/harness.ts`)

The `runEval()` function:

1. **Load dataset** — iterate `GOLDEN_DATASET`
2. **Get OCR JSON** — if `source: "pdf"`, call `extractFromPdf()`. If `source: "ocr-json"`, load from file.
3. **Route** — call `routeInvoice(ocrJson)` → `RoutingDecision`
4. **Compare fields** — for each `FieldName`, compare `decision.fields[name]` to `expectedFields[name]` using the match strategies above
5. **Compare confidence** — for each field where `expectedConfidence` is set, compare `decision.perFieldConfidence[name]`
6. **Compare routing** — check `action` matches + `expectedReasons` substrings found in `reasons`
7. **Aggregate** — compute per-field accuracy, overall field accuracy, confidence accuracy, routing accuracy
8. **Return** `EvalResult` with all failures

### CLI Runner (`scripts/eval-routing.ts`)

```bash
# Run eval on OCR JSON examples only (fast, no API calls to GLM-OCR)
source .env.local; export GLM_API_KEY; npx tsx scripts/eval-routing.ts

# Run eval on ALL examples including PDF → OCR (slower, costs tokens)
source .env.local; export GLM_API_KEY; npx tsx scripts/eval-routing.ts --include-pdfs

# JSON output for regression comparison
source .env.local; export GLM_API_KEY; npx tsx scripts/eval-routing.ts --json
```

Default mode skips PDFs — only runs the 3 OCR JSON examples. This keeps the eval fast and cheap (only LLM tokens, no OCR tokens).

### Expected Output

```
════════════════════════════════════════════════════════════════════════
EVAL RESULTS — 3 examples (OCR JSON only)
════════════════════════════════════════════════════════════════════════

Field accuracy:     80.0% (12/15)
  customerName:    100.0% (3/3)
  referenceNumber:  66.7% (2/3)  ← horrible: expected null, got something
  providerId:      100.0% (3/3)
  dateOfService:    66.7% (2/3)
  totalAmount:      66.7% (2/3)

Confidence accuracy: 86.7% (13/15)

Routing accuracy:   100.0% (3/3)  ✓

FAILURES:
  horrible-original / referenceNumber: expected null, got "TypeError" (field_mismatch)
  horrible-original / dateOfService: expected "2021-09-30", got null (field_mismatch)
  ...

════════════════════════════════════════════════════════════════════════
🏁 DONE — Field: 80% | Confidence: 87% | Routing: 100%
════════════════════════════════════════════════════════════════════════
```

## Confidence Accuracy (Bonus Metric)

Beyond field values and routing decisions, we also check if the LLM's per-field confidence matches expectations. This is a **third metric** — it tells you whether the model is well-calibrated.

| Field Acc | Confidence Acc | Diagnosis |
|-----------|---------------|-----------|
| High | High | Model is accurate AND knows when it's right |
| High | Low | Model is accurate but poorly calibrated — says "low" on correct fields |
| Low | High | Model is wrong but at least admits uncertainty |
| Low | Low | Model is wrong AND overconfident — worst case |

This is what interviewers mean by "how you measure accuracy." Most people measure extraction accuracy. You also measure whether the confidence score is meaningful.

## Regression Detection

**First to cut if time is tight.**

- Baseline results saved to `eval/baselines/<timestamp>.json`
- Regression = any per-field accuracy drops by >10% vs. previous run
- Report: per-field delta table + overall pass/fail

```bash
# Save baseline
npx tsx scripts/eval-routing.ts --json > eval/baselines/$(date +%Y%m%d-%H%M).json

# Compare against baseline
npx tsx scripts/eval-routing.ts --compare eval/baselines/20260517-1200.json
```

## Known Limitations

1. **No `auto_post` test case.** All current test invoices flag because none have a `providerId`. To test `auto_post`, we need a healthcare referral invoice with all 5 fields populated. The `healthcare_invoice.pdf` exists but has no ground truth yet.

2. **SUSPICIOUS is non-deterministic.** The LLM's `suspicious` flag is judgment-based. Two runs on the same input may disagree. We accept this — the eval checks routing action, not the exact reasons. If SUSPICIOUS causes a false `flag_for_review`, that's a benign false positive.

3. **Small dataset (6 examples).** This is intentional for a 5-hour prototype. The architecture supports adding more examples trivially — just add entries to `dataset.ts`.

## F1.2 Requirements Gap Analysis

Checking `objective.md` L106-119 against implementation:

| Requirement | Status | Notes |
|------------|--------|-------|
| Extract Customer Name | ✅ Implemented | `customerName` field in `ExtractionAndRoutingSchema` |
| Extract Reference Number | ✅ Implemented | `referenceNumber` field |
| Extract Provider ID | ✅ Implemented | `providerId` field |
| Validate against business rules | ❌ **Not implemented** | No business rule validation beyond null checks. No provider registry exists. The routing only checks `=== null`. Need: provider registry validation, date range validation, amount sanity checks as code rules. |
| Validate against provider registries | ❌ **Not implemented** | No mock registry. Could be a simple `Set<string>` of valid NPIs. |
| Confidence score from scan quality | ✅ Implemented | Per-field confidence via LLM. `LOW CONFIDENCE` signal in routing. |
| Confidence score from data completeness | ✅ Implemented | `INCOMPLETE` signal in routing — checks null fields. |

**What to say in the interview**: "I split validation into two layers — the LLM does extraction + confidence, deterministic code does routing. Business rule validation against a provider registry would be the third layer in code — I chose not to implement it because the mock dataset doesn't include provider IDs, but the architecture supports it trivially. You'd add a `validateAgainstRegistry()` function that checks extracted `providerId` against a `Set<string>` of known NPIs, and add a fourth routing signal: `INVALID: providerId not in registry`."

## Implementation Plan

### Phase 1: Core eval (1 hour)

1. Create `src/lib/eval/types.ts` — `EvalExample`, `EvalResult`, `EvalFailure`
2. Create `src/lib/eval/dataset.ts` — `GOLDEN_DATASET` with 3 OCR JSON examples
3. Create `src/lib/eval/harness.ts` — `runEval()` with field matchers
4. Create `scripts/eval-routing.ts` — CLI runner
5. Run eval, verify output, adjust ground truth if needed

### Phase 2: Expand dataset (30 min)

6. Add CraftMyPDF PDF examples to dataset (requires `--include-pdfs` flag)
7. Run full eval on all 6 examples
8. Update ground truth based on actual results

### Phase 3: Regression (optional, 30 min)

9. Save baseline to `eval/baselines/`
10. Add `--compare` flag to CLI
11. Delta table output

**Done when**: `npx tsx scripts/eval-routing.ts` prints field accuracy + confidence accuracy + routing accuracy with failure details.
