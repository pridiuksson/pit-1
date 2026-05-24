# Routing Rules for F1.2

## The Core Design

```
GLM-OCR JSON
┌──────────────────┐
│ md_results       │          LLM (generateText + Output.object)
│ data_info        │────────→ Extract fields + per-field confidence
│                  │          Flag suspicious documents
└──────────────────┘          ┌──────────────────────┐
                              │ fields + confidence   │
                              │ suspicious: boolean   │
                              │ suspicion_reasons: [] │
                              └──────────┬───────────┘
                                         │
                              ┌──────────▼───────────┐
                              │  Code (deterministic) │
                              │  INCOMPLETE?  → flag  │
                              │  LOW CONF?    → flag  │
                              │  SUSPICIOUS?  → flag  │
                              │  Neither? → auto-post │
                              └──────────────────────┘
```

Three concerns, three places:
1. **LLM** extracts fields, reports per-field confidence, flags if suspicious
2. **Code** makes the routing decision — deterministic, testable, version-controlled
3. **Zod** validates the shape — catches LLM hallucination

## What the LLM Does

One `generateText` + `Output.object()` call (current AI SDK API, replaces deprecated `generateObject`). Model: `glm-5-turbo` via `@ai-sdk/openai-compatible`. Input: `md_results` from GLM-OCR (skip `layout_details` — bounding boxes are useless for extraction, expensive in tokens). Output schema:

```typescript
// src/lib/routing.ts — ACTUAL IMPLEMENTED SCHEMA
const ConfidenceLevel = z.enum(["high", "medium", "low"]);

export const ExtractionAndRoutingSchema = z.object({
  customerName: z.union([z.string(), z.null()]),
  customerNameConfidence: ConfidenceLevel,
  referenceNumber: z.union([z.string(), z.null()]),
  referenceNumberConfidence: ConfidenceLevel,
  providerId: z.union([z.string(), z.null()]),
  providerIdConfidence: ConfidenceLevel,
  dateOfService: z.union([z.string(), z.null()]),
  dateOfServiceConfidence: ConfidenceLevel,
  totalAmount: z.union([z.string(), z.number(), z.null()]),
  totalAmountConfidence: ConfidenceLevel,
  suspicious: z.boolean(),
  suspicionReasons: z.array(z.string()).default([]),
});
```

> **Why flat instead of nested?** GLM models return confidence as suffixed fields naturally (e.g. `customerNameConfidence`). Nested `{value, confidence}` objects caused inconsistent output — the model sometimes flattened them, sometimes wrapped them in `{"answer": {...}}`. The flat suffixed pattern matches the model's natural output shape, eliminating parse failures. Discovered through iterative testing on `glm-5.1`, retained for `glm-5-turbo`.

The prompt tells the LLM to flag `suspicious: true` when:
- Date looks wrong (future, very old, or impossible format)
- Amount looks unusual (zero, negative, suspiciously large)
- Document doesn't look like an invoice
- Any extracted text looks garbled or corrupted

That's the SUSPICIOUS rule — the LLM uses its judgment. INCOMPLETE is **not** in the prompt. It's handled in code.

## What the Code Does

```typescript
// src/lib/routing.ts — ACTUAL IMPLEMENTED ROUTING DECISION
export interface RoutingDecision {
  action: "auto_post" | "flag_for_review";
  reasons: string[];
  fields: {
    customerName: string | null;
    referenceNumber: string | null;
    providerId: string | null;
    dateOfService: string | null;
    totalAmount: number | null;
  };
  perFieldConfidence: Record<string, "high" | "medium" | "low">;
}
```

Routing rules (deterministic, in code):
1. **INCOMPLETE** — required fields null? Check `customerName`, `referenceNumber`, `providerId`. If any is `null`, add `missing_field:<name>` to reasons.
2. **LOW CONFIDENCE** — any field with `"low"` confidence? Add `low_confidence:<name>` to reasons.
3. **SUSPICIOUS** — LLM flagged `suspicious: true`? Add the `suspicionReasons` to reasons.
4. **totalAmount** gets stripped of non-numeric chars: `Number(String(object.totalAmount).replace(/[^0-9.\-]/g, ""))`.
5. If `reasons.length > 0` → `flag_for_review`, else → `auto_post`.

**INCOMPLETE is deterministic.** The field is null or it isn't. Same input, same output, every time.

**LOW CONFIDENCE is deterministic given the LLM output.** The LLM says `confidence: "low"` or it doesn't. The routing code just checks.

**SUSPICIOUS is LLM judgment.** This is the only non-deterministic part. The LLM might jitter on edge cases. That's fine — it's a judgment call, and you can explain that honestly.

## Why This Design

| Decision | Why |
|----------|-----|
| LLM extracts fields (not regex) | GLM-OCR JSON is natural LLM food. Regex on markdown is brittle. |
| Per-field confidence | Feature is literally called "Confidence Scoring." This is the demo differentiator. |
| Routing in code (not prompt) | Deterministic, testable, version-controlled. Interviewers can read the rules. |
| Skip `layout_details` | Bounding boxes don't help extract "Customer Name." Save tokens. |
| `suspicious` is boolean + reasons | LLM does the judgment, code does the routing. Split concerns. |

## Implementation Gotchas

### glm-5-turbo over glm-5.1
Started with `glm-5.1` but it had poor schema compliance — it restructured the JSON output arbitrarily (wrapping in `{"answer": {...}}`, flattening nested objects, returning markdown code fences instead of raw JSON). `glm-5-turbo` respects the schema shape reliably and is faster.

### generateText + Output.object() (not generateObject)
The AI SDK v7 docs recommend `generateText` with `output: Output.object({ schema })` over the deprecated `generateObject`. Both work with `glm-5-turbo`, but `generateText` is the current documented API.

### AI SDK structured output limitation
The `@ai-sdk/openai-compatible` provider doesn't support `responseFormat` with Zhipu AI. The SDK warning: `"responseFormat" is not supported. JSON response format schema is only supported with structuredOutputs`. This doesn't break functionality — `Output.object()` still works via tool calling under the hood — but schema enforcement is client-side only.

### Direct client init (not lazy)
The Zhipu AI client is created at module scope with `createOpenAICompatible(...)`. The API key is read from `process.env.GLM_API_KEY`. When running via `npx tsx`, the env var must be loaded before execution (`source .env.local; export GLM_API_KEY`). No lazy init needed — the key is available at import time in Next.js (via `next.config` env loading), and scripts load it explicitly.

### totalAmount as string
The schema accepts `z.union([z.string(), z.number(), z.null()])` for `totalAmount` because LLMs sometimes return numbers as strings (e.g. `"$4,750.00"`). The routing code strips non-numeric characters: `Number(String(object.totalAmount).replace(/[^0-9.\-]/g, ""))`.

### suspicionReasons default
`suspicionReasons` uses `.default([])` because the LLM sometimes omits the field when `suspicious: false`. Without the default, Zod validation fails on the missing key.

## What the Eval Measures

**Two metrics. Both trivially explainable.**

### Metric 1: Field Extraction Accuracy

Did we extract the right values? Compare LLM-extracted fields to golden values.

```
Field accuracy: 85% (17/20 fields correct)
  customerName:    100% (2/2)
  referenceNumber:  50% (1/2)  ← easy invoice returned "Invoice No" not the actual number
  providerId:        0% (0/2)  ← not present in test invoices
  dateOfService:   100% (2/2)
  totalAmount:     100% (2/2)
```

### Metric 2: Routing Accuracy

Did we route correctly? Compare routing decision to expected.

```
Routing accuracy: 100% (2/2 correct)
  easy invoice:    flag_for_review ✓ (missing providerId, future date)
  complex invoice: flag_for_review ✓ (missing providerId, old date)
```

### Eval Schema

```typescript
interface EvalExample {
  id: string;
  file: string;
  expectedFields: Record<string, string | number | null>;
  expectedAction: "auto_post" | "flag_for_review";
  expectedReasons: string[];   // substring match, not exact
  difficulty: "easy" | "medium" | "hard";
}

interface EvalResult {
  fieldAccuracy: number;
  perFieldAccuracy: Record<string, number>;
  routingAccuracy: number;
  total: number;
  failures: EvalFailure[];
}
```

### What the Numbers Tell You

| Scenario | Means | Fix |
|----------|-------|-----|
| Field accuracy high, routing accuracy low | Extraction works, routing rules are wrong | Adjust routing code or prompt |
| Field accuracy low, routing accuracy high | Extraction is bad but you're catching it | Better prompt or model |
| Both low | Fundamental pipeline issues | Fix extraction first |
| Both high | Working | Add harder test cases |

## What Happens With the Real Test Data

Running the two JSONs from `tests/JSONs/` through this pipeline:

**Easy invoice** (`easy invoice.json` — from `tests/JSONs/`):
- `customerName`: "Pit.com" (from BILL TO section) — high confidence
- `referenceNumber`: null (the text says "Invoice No" — the LLM correctly identifies this as a label, not a value)
- `providerId`: null (no provider field in this invoice) — low confidence
- `dateOfService`: "2026-05-17" — high confidence
- `totalAmount`: 2039.46 — high confidence
- → **flag_for_review**: missing referenceNumber, missing providerId

**Complex invoice** (`complex invoice.json` — from `tests/JSONs/`):
- `customerName`: "Orsis Pte Ltd" — high confidence
- `referenceNumber`: "INV38379" — high confidence
- `providerId`: null (no provider field) — low confidence
- `dateOfService`: "2021-09-30" — high confidence
- `totalAmount`: 1890.69 — high confidence
- → **flag_for_review**: missing providerId

**Easy invoice** (generated via CraftMyPDF, template `27c77b235f2b4ee2`):
- `customerName`: "Osiris Pte Ltd" — high confidence
- `referenceNumber`: "INV-2026-04821" — high confidence
- `providerId`: null — low confidence
- `dateOfService`: "2026-04-28" — high confidence
- `totalAmount`: 4900 — high confidence
- → **flag_for_review**: missing providerId

**Complex invoice** (generated via CraftMyPDF, template `a1577b235f240492`):
- `customerName`: "Osiris Pte Ltd" — high confidence
- `referenceNumber`: "INV-2026-04821" — high confidence
- `providerId`: null — low confidence
- `dateOfService`: "2026-04-28" — high confidence
- `totalAmount`: 4900 — medium confidence (LLM computed from items, no explicit total row)
- → **flag_for_review**: missing providerId

**Horrible invoice** (generated via CraftMyPDF, template `f7377b235f252398`):
- `customerName`: null — low confidence
- `referenceNumber`: null — low confidence
- `providerId`: null — low confidence
- `dateOfService`: "2026-04-28" — high confidence
- `totalAmount`: 4750 — high confidence
- → **flag_for_review**: INCOMPLETE (3 null fields), LOW CONFIDENCE (3 fields)

All invoices get flagged because none have a `providerId` (healthcare NPI) — they're generic invoices, not healthcare referrals. Even the horrible template correctly extracts date and amount at high confidence despite its deeply nested structure.

The pipeline handles all three CraftMyPDF templates:
- **Easy** (`27c77b235f2b4ee2`) — `invoice_number`, `date`, `due_date`, `company_name`, `email`, `client`, `client_address`, items with `description`/`quantity`/`unit_price`/`total`, `gross_total`
- **Complex** (`a1577b235f240492`) — `company_name`, `company_address`, `company_email`, `bill_to`, `bill_to_address`, `invoice_no`, `invoice_date`, `invoice_due_date`, `footer`, `balance`, `logo`, `currency`, items with `description`/`qty`/`unitprice`
- **Horrible** (`f7377b235f252398`) — `invoice_number`, `date`, `currency`, `client` object, nested `items` with `project`/`project_manager`/`sub_total_amount`/`item_lines[]`, `gross_total`

## Deliverables

### D1: Ingestion Pipeline ✅ DONE
- `src/lib/extraction.ts` — `extractFromPdf()` returns raw `GlmOcrResponse`
- `src/lib/schemas.ts` — `GlmOcrResponseSchema` for response validation
- Test scripts: `tests/scripts/test-glm-ocr.ts`, `tests/scripts/test-extraction.ts`

### D2: LLM Routing ✅ DONE (MUL-26)
- `src/lib/routing.ts` — `routeInvoice()` with `ExtractionAndRoutingSchema`
- Model: `glm-5-turbo` via `@ai-sdk/openai-compatible`
- API: `generateText` + `Output.object()` (current AI SDK v7 pattern)
- Flat suffixed-confidence schema (matches GLM model output shape)
- Deterministic routing: INCOMPLETE + LOW CONFIDENCE + SUSPICIOUS → `flag_for_review`
- E2E test: `scripts/test-e2e.ts` (PDF → OCR → routing)
- Routing test: `scripts/test-routing.ts` (OCR JSON → routing)
- Verified on all 3 CraftMyPDF templates (easy, complex, horrible)

### D3: Eval (MUL-25) — Plan in `Knowledge/eval.md`
**Build `src/lib/eval/`**:
- `types.ts` — `EvalExample`, `EvalResult`, `EvalFailure`, `FieldName`
- `dataset.ts` — `GOLDEN_DATASET` with 6 examples (3 OCR JSON + 3 PDF)
- `harness.ts` — `runEval()` — field accuracy + confidence accuracy + routing accuracy
- `scripts/eval-routing.ts` — CLI runner with `--include-pdfs` and `--json` flags

**Three metrics**: Field extraction accuracy, confidence calibration accuracy, routing decision accuracy.
**Six test cases**: easy-original, complex-original, horrible-original, easy-craftmypdf, complex-craftmypdf, horrible-craftmypdf.

**Done when**: `npx tsx scripts/eval-routing.ts` prints field accuracy + confidence accuracy + routing accuracy with failure details.

**See `Knowledge/eval.md`** for full plan, ground truth, architecture, and implementation phases.

### D4: Regression Detection (cut if time tight)
Persist eval results to `eval/baselines/<timestamp>.json`, compare across runs. First to cut.

## What Impresses in an Interview

1. **Per-field confidence.** The feature is "Confidence Scoring." You actually score confidence per field. Most candidates would return a single number.
2. **LLM for extraction, code for routing.** You split concerns correctly. The LLM does what LLMs are good at (reading documents). The code does what code is good at (deterministic rules).
3. **Two metrics, both meaningful.** Field accuracy tells you about extraction. Routing accuracy tells you about rules. You can diagnose and improve both independently.
4. **Honest about non-determinism.** "SUSPICIOUS might jitter on edge cases. That's a judgment call." That's mature engineering, not hand-waving.
5. **No regex.** You didn't build a brittle parser. You used the right tool for the job.

## Running the Full Pipeline

```bash
# Test routing on pre-existing OCR JSONs
source .env.local; export GLM_API_KEY; npx tsx scripts/test-routing.ts

# End-to-end: PDF → GLM-OCR → LLM routing
source .env.local; export GLM_API_KEY; npx tsx scripts/test-e2e.ts tests/PDFs/easy_invoice.pdf
source .env.local; export GLM_API_KEY; npx tsx scripts/test-e2e.ts tests/PDFs/complex_invoice.pdf
source .env.local; export GLM_API_KEY; npx tsx scripts/test-e2e.ts tests/PDFs/horrible_invoice.pdf
```

Test files:
- `tests/JSONs/` — Pre-existing OCR output JSONs (easy, complex)
- `tests/PDFs/` — Generated PDFs (easy, complex, horrible)
- `scripts/test-routing.ts` — Test routing on OCR JSONs
- `scripts/test-e2e.ts` — Full pipeline: PDF → OCR → routing (takes PDF path as arg)
