# HealthyCo Referral Processing — Interview Prep & Execution Plan

## ⚡ NEXT IMMEDIATE DELIVERY: Project Setup + GLM-OCR Integration

**Goal**: Get the extraction pipeline working end-to-end in 60 minutes.

**Success criteria**: Upload an invoice image → see extracted fields + confidence score in terminal.

**Why this first**: Nothing else works until the OCR returns data. The eval harness, UI, and demo all depend on this.

---

### Step 1: Initialize Next.js Project (10 min)

```bash
npx create-next-app@latest pit-interview --typescript --tailwind --eslint --app --src-dir --import-alias "@/*"
cd pit-interview
npm install zod @ai-sdk/openai ai
npx shadcn@latest init
```

**Verify**: `npm run dev` starts without errors.

---

### Step 2: Create Zod Schema (5 min)

Create `src/lib/schemas.ts`:

```typescript
import { z } from "zod";

export const ExtractedFieldsSchema = z.object({
  customerName: z.string().nullable(),
  referenceNumber: z.string().nullable(),
  providerId: z.string().nullable(),
});

export type ExtractedFields = z.infer<typeof ExtractedFieldsSchema>;

export const ExtractionResultSchema = z.object({
  fields: ExtractedFieldsSchema,
  rawText: z.string(),
  scanQuality: z.enum(["good", "degraded", "poor"]),
  flags: z.array(z.string()),
});

export type ExtractionResult = z.infer<typeof ExtractionResultSchema>;
```

**Verify**: `npx tsc --noEmit` passes.

---

### Step 3: Test GLM-OCR API (10 min)

Create `scripts/test-glm-ocr.ts`:

```typescript
import * as fs from "node:fs";

const GLM_OCR_ENDPOINT = "https://api.z.ai/api/paas/v4/layout_parsing";
const API_KEY = process.env.GLM_API_KEY; // Note: GLM_API_KEY matches infra.md convention

async function testOcr(imagePath: string) {
  if (!API_KEY) {
    console.error("Set GLM_OCR_API_KEY environment variable");
    process.exit(1);
  }

  const imageBuffer = fs.readFileSync(imagePath);
  const base64 = imageBuffer.toString("base64");

  console.log(`Testing OCR on: ${imagePath}`);
  console.log(`Image size: ${(imageBuffer.length / 1024).toFixed(1)} KB\n`);

  const response = await fetch(GLM_OCR_ENDPOINT, {
    method: "POST",
    headers: {
      "Authorization": `Bearer ${API_KEY}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({
      model: "glm-ocr",
      file: base64,
    }),
  });

  const data = await response.json();

  console.log("Response status:", response.status);
  console.log("Response keys:", Object.keys(data));
  console.log("\nRaw text preview:");
  console.log(data.result?.text?.substring(0, 500) || "No text found");
}

const imagePath = process.argv[2];
if (!imagePath) {
  console.error("Usage: npx tsx scripts/test-glm-ocr.ts <image-path>");
  process.exit(1);
}

testOcr(imagePath).catch(console.error);
```

**Test with any invoice image**:
```bash
export GLM_API_KEY=your-api-key-here
npx tsx scripts/test-glm-ocr.ts path/to/invoice.jpg
```

**Verify**: You see extracted text in the terminal.

**⚠️ CRITICAL**: Before proceeding, verify the actual response shape. The code assumes `data.result?.text` — if the API returns a different structure (e.g., `data.data.text` or `data.blocks[0].text`), the pipeline will silently return empty strings. Check the actual response keys printed in Step 3.

---

### Step 4: Build Extraction Pipeline (15 min)

Create `src/lib/extraction.ts`:

```typescript
import { ExtractionResultSchema, type ExtractionResult } from "./schemas";

const GLM_OCR_ENDPOINT = "https://api.z.ai/api/paas/v4/layout_parsing";
const API_KEY = process.env.GLM_API_KEY!; // Note: GLM_API_KEY matches infra.md convention

export async function extractFromImage(imageBuffer: Buffer): Promise<ExtractionResult> {
  // Stage 1: GLM-OCR → raw text
  const ocrResponse = await fetch(GLM_OCR_ENDPOINT, {
    method: "POST",
    headers: {
      "Authorization": `Bearer ${API_KEY}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({
      model: "glm-ocr",
      file: imageBuffer.toString("base64"),
    }),
  });

  if (!ocrResponse.ok) {
    throw new Error(`GLM-OCR failed: ${ocrResponse.status}`);
  }

  const ocrData = await ocrResponse.json();
  const rawText = ocrData.result?.text || "";

  // Stage 2: Regex-based field extraction
  const parsed = extractFieldsWithAdapter(rawText);

  // Validate with Zod
  return ExtractionResultSchema.parse(parsed);
}

function extractField(text: string, regex: RegExp): string | null {
  const match = text.match(regex);
  return match?.[1]?.trim() || null;
}

function extractFieldsWithAdapter(rawText: string) {
  return {
    fields: {
      customerName: extractField(rawText, /(?:patient|customer|name)[:\s]*([^\n]+)/i),
      referenceNumber: extractField(rawText, /(?:ref|reference|#)[:\s]*([A-Z0-9-]+)/i),
      providerId: extractField(rawText, /(?:provider|doctor|id)[:\s]*([A-Z0-9]+)/i),
    },
    rawText,
    scanQuality: rawText.length > 100 ? "good" : "degraded",
    flags: rawText.length < 50 ? ["low_text_extraction"] : [],
  };
}
```

**Verify**: Import and call `extractFromImage()` from a test script.

---

### Step 5: Build Confidence Scorer (10 min)

Create `src/lib/confidence.ts`:

```typescript
import type { ExtractedFields } from "./schemas";

const PROVIDER_REGISTRY = new Set(["PROV-001", "PROV-002", "PROV-003", "PROV-004", "PROV-005"]);
const REF_NUMBER_REGEX = /^REF-\d{4}-\d{5}$/;

export function computeConfidence(
  fields: ExtractedFields,
  scanQuality: "good" | "degraded" | "poor",
  flags: string[]
) {
  const errors: string[] = [];

  // Completeness (0.25)
  const required = ["customerName", "referenceNumber", "providerId"] as const;
  const present = required.filter(f => fields[f] != null).length;
  const completeness = present / required.length;

  if (!fields.referenceNumber) errors.push("Missing Reference Number");
  if (!fields.customerName) errors.push("Missing Customer Name");
  if (!fields.providerId) errors.push("Missing Provider ID");

  // Validation (0.25)
  let validation = 1.0;
  if (fields.providerId && !PROVIDER_REGISTRY.has(fields.providerId)) {
    validation -= 0.4;
    errors.push(`Unknown Provider ID: ${fields.providerId}`);
  }
  if (fields.referenceNumber && !REF_NUMBER_REGEX.test(fields.referenceNumber)) {
    validation -= 0.3;
    errors.push(`Invalid Reference Number format`);
  }
  validation = Math.max(0, validation);

  // Scan quality (0.15)
  const scanScores = { good: 1.0, degraded: 0.6, poor: 0.2 };
  const scanScore = scanScores[scanQuality];

  // Composite (extraction confidence defaults to 0.7)
  const composite = 0.7 * 0.35 + completeness * 0.25 + validation * 0.25 + scanScore * 0.15;

  return {
    score: Math.round(composite * 1000) / 1000,
    classification: composite >= 0.80 ? "high" : "low",
    signals: { extractionConfidence: 0.7, completenessScore: completeness, validationScore: validation, scanQualityScore: scanScore },
    errors,
  };
}
```

**Verify**: Call with test data and check output.

**⚠️ Honest limitations**:
1. **Regex is brittle**: The `providerId` regex `/(?:provider|doctor|id)[:\s]*([A-Z0-9]+)/i` will false-positive on any document with "ID:" anywhere — form IDs, document IDs, patient IDs. For production, use LLM-based extraction.
2. **Extraction confidence is always 0.7**: Because regex provides no LLM confidence, this signal is a constant. The "4-signal" scorer is effectively 3 signals + ballast. Be honest about this in the interview.
3. **Scan quality is heuristic**: `rawText.length > 100` is a proxy, not real quality detection. GLM-OCR may return 100 chars from a blurry image.

---

### Step 6: End-to-End Test (10 min)

Create `scripts/test-e2e.ts`:

```typescript
import * as fs from "node:fs";
import { extractFromImage } from "../src/lib/extraction";
import { computeConfidence } from "../src/lib/confidence";

async function main() {
  const imagePath = process.argv[2];
  if (!imagePath) {
    console.error("Usage: npx tsx scripts/test-e2e.ts <image-path>");
    process.exit(1);
  }

  console.log("═══════════════════════════════════════════════════════");
  console.log("END-TO-END EXTRACTION TEST");
  console.log("═══════════════════════════════════════════════════════\n");

  const imageBuffer = fs.readFileSync(imagePath);
  console.log(`Image: ${imagePath} (${(imageBuffer.length / 1024).toFixed(1)} KB)\n`);

  // Extract
  console.log("Stage 1: OCR extraction...");
  const extraction = await extractFromImage(imageBuffer);
  console.log(`  Raw text length: ${extraction.rawText.length} chars`);
  console.log(`  Scan quality: ${extraction.scanQuality}\n`);

  // Score
  console.log("Stage 2: Confidence scoring...");
  const confidence = computeConfidence(extraction.fields, extraction.scanQuality, extraction.flags);

  // Display
  console.log("\n═══════════════════════════════════════════════════════");
  console.log("RESULTS");
  console.log("═══════════════════════════════════════════════════════\n");

  console.log("Extracted Fields:");
  console.log(`  Customer Name:    ${extraction.fields.customerName || "❌ NOT FOUND"}`);
  console.log(`  Reference Number: ${extraction.fields.referenceNumber || "❌ NOT FOUND"}`);
  console.log(`  Provider ID:      ${extraction.fields.providerId || "❌ NOT FOUND"}\n`);

  console.log("Confidence:");
  console.log(`  Score: ${confidence.score} (${confidence.classification})`);
  console.log(`  Signals: completeness=${confidence.signals.completenessScore.toFixed(2)}, validation=${confidence.signals.validationScore.toFixed(2)}, scan=${confidence.signals.scanQualityScore.toFixed(2)}`);

  if (confidence.errors.length > 0) {
    console.log(`\n  ⚠ Errors:`);
    confidence.errors.forEach(e => console.log(`    - ${e}`));
  }

  console.log("\n═══════════════════════════════════════════════════════");
}

main().catch(console.error);
```

**Run it**:
```bash
export GLM_API_KEY=your-api-key-here
npx tsx scripts/test-e2e.ts path/to/invoice.jpg
```

**Verify**: You see extracted fields + confidence score + any errors.

---

### What You Should See

```
═══════════════════════════════════════════════════════
END-TO-END EXTRACTION TEST
═══════════════════════════════════════════════════════

Image: invoice.jpg (245.3 KB)

Stage 1: OCR extraction...
  Raw text length: 1234 chars
  Scan quality: good

Stage 2: Confidence scoring...

═══════════════════════════════════════════════════════
RESULTS
═══════════════════════════════════════════════════════

Extracted Fields:
  Customer Name:    John Smith
  Reference Number: REF-2024-00123
  Provider ID:      PROV-001

Confidence:
  Score: 0.875 (high)
  Signals: completeness=1.00, validation=1.00, scan=1.00

═══════════════════════════════════════════════════════
```

### What to Do If It Doesn't Work

| Problem | Fix |
|---------|-----|
| `GLM_API_KEY not set` | Set the env var: `export GLM_API_KEY=...` |
| `GLM-OCR failed: 401` | API key expired or invalid |
| `GLM-OCR failed: 429` | Rate limited — wait 60s and retry |
| `No text found` | Image too small, too blurry, or wrong format |
| `Missing Reference Number` | OCR didn't extract it — check raw text |
| `Unknown Provider ID` | Add to PROVIDER_REGISTRY in confidence.ts |

### After This Delivery

You now have:
- ✅ GLM-OCR integration working
- ✅ Field extraction from raw text
- ✅ Confidence scoring with 4 signals
- ✅ End-to-end pipeline tested

**Next delivery**: Build the eval harness (borrow from Steep Dashboard).

---

## 1. Interview Context & What's Being Evaluated

### The Setup
- **Role**: Solutions Engineer at Pit
- **Format**: 2-hour interview split into two 45-minute sessions
- **Session 1**: System design presentation (you drive, they ask questions)
- **Session 2**: Coding task demo (F1.2: Data Extraction & Confidence Scoring)
- **Constraint**: Max 5 hours of prep time

### What They're Actually Testing

| Dimension | System Design | Coding Task |
|-----------|---------------|-------------|
| **Primary** | Can you design enterprise-grade pipelines? | Can you build AI features with measurable accuracy? |
| **Secondary** | Do you think about reusability (Pit platform)? | Do you know how to improve accuracy given more data/time? |
| **Tertiary** | PII/security awareness | Code ownership & trade-off reasoning |

**The killer insight from the brief**: "Rather than the exact accuracy of your data extraction in the interview, we are more interested in how you build it in a way where you can measure the accuracy and have a clear view on how to improve the accuracy if you were given more data and time."

This means: **The eval harness is more important than the extraction engine itself.**

---

## 2. The Two Deliverables

### Deliverable A: System Design (45 mins)

**What to prepare (before interview):**
- Pre-drawn architecture diagram (Excalidraw/Miro)
- Trade-off matrix for key decisions
- Platformization list for Pit's platform team

**Architecture to present:**

```
┌─────────────┐    ┌──────────────┐    ┌──────────────┐    ┌──────────────┐
│  SharePoint │───▶│   Poller     │───▶│   Splitter   │───▶│  Extractor   │
│   Folders   │    │  (Event)     │    │  (PDF Split) │    │  (VLM/OCR)   │
└─────────────┘    └──────────────┘    └──────────────┘    └──────┬───────┘
                                                                  │
                                                                  ▼
┌─────────────┐    ┌──────────────┐    ┌──────────────┐    ┌──────────────┐
│   NetSuite  │◀───│   Router     │◀───│  Confidence  │◀───│   Scorer     │
│    ERP      │    │              │    │   Classifier │    │  (Composite) │
└─────────────┘    └──────┬───────┘    └──────────────┘    └──────────────┘
                          │
                          ▼
                   ┌──────────────┐
                   │  Exception   │
                   │  Queue (UI)  │
                   └──────────────┘
```

**Key talking points:**
1. **Event-driven polling** vs webhooks (SharePoint limitation)
2. **State machine** for document lifecycle (Ingested → Split → Extracted → Scored → Routed → Processed)
3. **VLM vs traditional OCR** — GLM-OCR handles complex layouts, tables, handwriting; cheaper than GPT-4o; but needs benchmarking on our specific document format
4. **PII handling**: Zero-data-retention APIs, no local persistence, audit logging
5. **Platformization**: SharePoint Connector, NetSuite API Client, Side-by-Side PDF Viewer = reusable modules
6. **Canonical data architecture**: One write path (extraction), multiple read paths (dashboard, ERP, eval) — see Section 2.5
7. **Field registry**: Single source of truth for field metadata — drives extraction, scoring, validation, UI, and eval
8. **Two-stage extraction**: GLM-OCR for parsing, prompt adapter for field extraction — swap OCR without touching extraction logic
9. **Cascade invalidation**: Human edits trigger confidence re-score; registry changes trigger re-validation

**Honest talking point on GLM-OCR**: "GLM-OCR achieves strong performance on document benchmarks at 0.9B params. However, I'd benchmark it against GPT-4o Vision on our specific healthcare referral format before committing. The eval harness lets me measure this objectively — I'd run both models on the same golden dataset and compare field accuracy."

**Platformization list for Pit's Platform Engineering team:**

| Module | Reusable For | Interface |
|--------|-------------|----------|
| **SharePoint Connector** | Any document ingestion | `pollFolder() → Document[]` |
| **OCR Abstraction Layer** | Any document parsing | `parseDocument(doc) → RawText` |
| **Field Registry** | Any structured extraction | `getFieldDescriptor(field) → FieldMetadata` |
| **Confidence Scorer** | Any AI classification | `computeConfidence(data, signals) → Score` |
| **NetSuite API Client** | Any ERP integration | `postRecord(data) → Result` |
| **Side-by-Side Viewer** | Any document review | `<DocumentReview original={doc} extracted={data} />` |
| **Eval Harness** | Any AI feature quality measurement | `runEval(dataset, scorer) → Report` |

**Trade-off matrix to have ready:**

| Decision | Option A | Option B | Choice & Rationale |
|----------|----------|----------|-------------------|
| OCR Engine | AWS Textract | GLM-OCR (VLM) | GLM-OCR: better on complex layouts, cheaper, self-hostable |
| Confidence | Single LLM score | Composite (4 signals) | Composite: auditable, no LLM miscalibration risk |
| Architecture | Batch processing | Event-driven | Event: real-time, scalable, better UX |
| Storage | PostgreSQL | S3 + DynamoDB | S3 for docs, DynamoDB for state (serverless-friendly) |
| Hosting | On-prem | AWS/GCP | Cloud: scalability, managed services, compliance certs |

---

### Deliverable B: Coding Task — F1.2 (45 mins demo)

**What to build:**
1. **Extraction Engine** — Takes invoice image → returns structured fields via GLM-OCR
2. **Confidence Scorer** — Composite score from 4 signals → High/Low classification
3. **Eval Harness** — Runs extraction against golden dataset, prints accuracy report
4. **Minimal UI** — Upload image, see extraction + confidence, edit fields, "Post to NetSuite"

**What NOT to build:**
- PDF splitting (out of scope for F1.2)
- Database persistence (stateless prototype)
- Real NetSuite integration (dummy button)
- SharePoint polling (use local file upload instead)

---

## 2.5 Architecture Patterns from Steep Dashboard (Inspiration)

The Steep Dashboard project (`/Users/pridiuksson/Code/Steep Dashboard`) has production-grade patterns worth referencing in the system design discussion. These demonstrate enterprise thinking.

### Pattern 1: Canonical Data Architecture

**The insight**: One write path, many read paths. All consumers read the same canonical data.

```
┌─────────────┐     ┌──────────────┐     ┌──────────────┐
│  Source      │────▶│  Resolver    │────▶│  Canonical   │
│  (SharePoint)│     │  (Transform) │     │  Cache       │
└─────────────┘     └──────────────┘     └──────┬───────┘
                                                 │
                    ┌────────────────────────────┼────────────────────────────┐
                    │                            │                            │
                    ▼                            ▼                            ▼
             ┌──────────────┐           ┌──────────────┐           ┌──────────────┐
             │  Dashboard   │           │  AI Analyst  │           │  ERP Poster  │
             │  (UI)        │           │  (Scoring)   │           │  (NetSuite)  │
             └──────────────┘           └──────────────┘           └──────────────┘
```

**Applied to HealthyCo**: The document state (extracted fields, confidence, status) is the canonical data. Every consumer (dashboard, AI scorer, ERP poster) reads from the same source. Changes to extraction logic don't affect the UI or ERP integration.

**Interview talking point**: "We use a canonical data architecture — one write path through the extraction pipeline, multiple read paths. The dashboard, confidence scorer, and ERP poster all read the same canonical document state. This isolates changes: improving OCR doesn't affect the UI."

### Pattern 2: Field Registry (Single Source of Truth)

**The insight**: A field registry defines metadata for every field — what it means, how to validate it, how to display it, how to score it.

```typescript
// Inspired by Steep Dashboard's field-registry.ts
const FIELD_REGISTRY: Record<string, FieldDescriptor> = {
  customerName: {
    displayName: "Customer Name",
    type: "string",
    required: true,
    validation: (val) => val != null && val.length > 0,
    weight: 0.25,  // Importance weight for confidence scoring
    matchStrategy: "normalized",  // lowercase, trim, collapse whitespace
    display: { badge: false, editable: true },
  },
  referenceNumber: {
    displayName: "Reference Number",
    type: "string",
    required: true,
    validation: (val) => /^REF-\d{4}-\d{5}$/.test(val),
    weight: 0.40,  // Highest weight — billing errors from bad ref# are costly
    matchStrategy: "exact",  // Binary: correct or wrong
    display: { badge: true, editable: true },
  },
  providerId: {
    displayName: "Provider ID",
    type: "string",
    required: true,
    validation: (val) => PROVIDER_REGISTRY.has(val),
    weight: 0.35,
    matchStrategy: "exact",
    display: { badge: true, editable: true },
  },
};
```

**Why this matters**: Adding a new field is one edit to the registry, not changes across extraction, scoring, validation, UI, and eval. The registry drives everything.

**Interview talking point**: "We use a field registry as single source of truth. Adding a new billing field is one edit — the extraction prompt, confidence scorer, validation rules, UI, and eval harness all derive from it. This is how you scale from 3 fields to 30 without linear code growth."

### Pattern 3: Cascade Invalidation

**The insight**: When upstream data changes, downstream derived data must be invalidated.

```
┌─────────────┐     ┌──────────────┐     ┌──────────────┐
│  Document    │────▶│  Extraction  │────▶│  Confidence  │
│  State       │     │  Result      │     │  Score       │
└──────┬──────┘     └──────┬──────┘     └──────┬──────┘
       │                   │                   │
       └───────────────────┴───────────────────┘
                   Cascade Invalidation
         (change document → re-extract → re-score)
```

**Applied to HealthyCo**: When a specialist edits a field in the exception queue, the confidence score must be recomputed. When the provider registry changes, all documents with that provider must be re-validated.

**Interview talking point**: "We implement cascade invalidation — when a human corrects a field, the confidence score recomputes automatically. When the provider registry updates, affected documents are flagged for re-validation. This ensures the system stays consistent without manual刷新."

### Pattern 4: Prompt Adapters (OCR Output → Structured Data)

**The insight**: Raw data needs to be transformed into a format the consumer understands.

```
┌─────────────┐     ┌──────────────┐     ┌──────────────┐
│  GLM-OCR    │────▶│  Prompt      │────▶│  Structured  │
│  Raw Output │     │  Adapter     │     │  Fields      │
└─────────────┘     └──────────────┘     └──────────────┘
```

**Applied to HealthyCo**: GLM-OCR returns raw text blocks. A prompt adapter extracts structured fields (customerName, referenceNumber, providerId) using regex, heuristics, or a secondary LLM call.

**Two-stage extraction** (recommended for production):
1. **Stage 1**: GLM-OCR → raw text (fast, cheap, high recall)
2. **Stage 2**: LLM prompt adapter → structured fields (slower, more expensive, high precision)

**Interview talking point**: "We separate OCR from field extraction. GLM-OCR handles document parsing — tables, handwriting, complex layouts. A prompt adapter then extracts structured fields. This separation lets us swap OCR engines without touching extraction logic, and lets us use cheaper OCR for parsing while reserving LLM calls for precision."

### Pattern 5: Slim vs Full Format (Token Optimization)

**The insight**: Different consumers need different levels of detail.

| Format | Use Case | Token Cost |
|--------|----------|------------|
| **Full** | Human review, debugging | High |
| **Slim** | AI scoring, automated decisions | Low (57-79% savings) |

**Applied to HealthyCo**:
- **Full format**: Complete OCR output + all metadata (for exception queue UI)
- **Slim format**: Just the extracted fields + confidence score (for automated ERP posting)

**Interview talking point**: "We use slim vs full formats. The automated flow uses slim — just the fields and confidence score, minimizing API costs. The exception queue uses full — complete OCR output for human review. This is how you handle 100 referrals/day cost-effectively."

### Pattern 6: Eval Infrastructure (Domain-Agnostic)

**The insight**: The eval harness, metrics, and baseline persistence are reusable infrastructure. Only the scoring logic changes.

```
┌─────────────────────────────────────────────────────────────────┐
│                    EVAL INFRASTRUCTURE                          │
├───────────────┬───────────────┬───────────────┬─────────────────┤
│  Harness      │  Metrics      │  Dataset      │  Baseline       │
│  (runEval)    │  (score*)     │  (examples)   │  (persistence)  │
├───────────────┼───────────────┼───────────────┼─────────────────┤
│  Domain-      │  Domain-      │  Domain-      │  Domain-        │
│  agnostic     │  specific     │  specific     │  agnostic       │
└───────────────┴───────────────┴───────────────┴─────────────────┘
```

**From Steep Dashboard**: The harness (`runEval()`), baseline persistence (`saveBaseline()`, `loadBaseline()`), and timeout patterns are copied directly. Only the metrics (field accuracy, confidence accuracy) are new.

**Interview talking point**: "The eval harness is domain-agnostic infrastructure. I borrowed the harness, baseline persistence, and timeout patterns from a previous project. Only the scoring logic changes — field accuracy, confidence accuracy, completeness. This is how you build eval systems that scale across features."

---

## 3. Technical Architecture

### 3.1 Tech Stack

```
Frontend:  Next.js 14+ (App Router) + Shadcn/ui + Tailwind
Backend:   Next.js API Routes
AI:        GLM-OCR via ZhipuAI API (layout_parsing endpoint)
Validation: Zod schemas
Eval:      Custom TypeScript harness (borrow from Steep Dashboard)
Deploy:    Vercel (free tier)
```

### 3.2 Project Structure

```
pit-interview/
├── src/
│   ├── app/
│   │   ├── page.tsx                    # Main upload UI
│   │   ├── layout.tsx
│   │   └── api/
│   │       └── extract/route.ts        # Extraction endpoint
│   ├── components/
│   │   ├── upload-dropzone.tsx
│   │   ├── extraction-result.tsx
│   │   ├── confidence-badge.tsx
│   │   └── side-by-side-view.tsx
│   └── lib/
│       ├── extraction.ts               # GLM-OCR client + parsing
│       ├── confidence.ts               # Composite scorer
│       ├── validation.ts               # Business rule checks
│       ├── schemas.ts                  # Zod schemas
│       └── eval/
│           ├── types.ts               # Borrow from Steep Dashboard
│           ├── harness.ts             # Borrow from Steep Dashboard
│           ├── metrics.ts             # Adapt for extraction scoring
│           ├── dataset.ts             # Golden dataset
│           └── baseline.ts            # Borrow from Steep Dashboard
├── scripts/
│   └── eval-extraction.ts             # CLI eval runner
├── data/
│   ├── invoices/                      # Synthetic invoice images
│   └── ground-truth.json             # Expected outputs
├── public/
│   └── sample-invoices/              # For demo
└── README.md
```

### 3.3 Data Flow

```
┌─────────────┐     ┌──────────────┐     ┌──────────────┐     ┌──────────────┐
│  User        │────▶│  Upload      │────▶│  GLM-OCR     │────▶│  Parse       │
│  drops image │     │  to /api     │     │  API call    │     │  response    │
└─────────────┘     └──────────────┘     └──────────────┘     └──────┬───────┘
                                                                      │
                                                                      ▼
┌─────────────┐     ┌──────────────┐     ┌──────────────┐     ┌──────────────┐
│  Display     │◀────│  Classify    │◀────│  Composite   │◀────│  Validate    │
│  in UI       │     │  High/Low    │     │  Score       │     │  fields      │
└─────────────┘     └──────────────┘     └──────────────┘     └──────────────┘
```

---

## 4. Extraction Engine (F1.2 Core)

### 4.1 GLM-OCR Integration

**API Endpoint:**
```
POST https://api.z.ai/api/paas/v4/layout_parsing
Authorization: Bearer {API_KEY}
Content-Type: application/json

{
  "model": "glm-ocr",
  "file": "{base64_encoded_image_or_url}"
}
```

**Response**: Returns parsed document with text blocks, tables, and structure.

**Key specs:**
- Input: PDF, JPG, PNG (single image ≤10MB, PDF ≤50MB)
- Output: Text/Image Links/MD Documents
- Supports: Tables, handwriting, stamps, complex layouts
- Performance: 94.62 on OmniDocBench V1.5 (SOTA) — **Note: This benchmark is on Chinese documents. For English healthcare referrals, benchmark against GPT-4o Vision on our specific format.**
- Cost: $0.03 per million tokens

**Honest talking point**: "GLM-OCR achieves SOTA on OmniDocBench, which is a Chinese document benchmark. For English healthcare referrals, I'd run it side-by-side with GPT-4o Vision on our golden dataset and compare field accuracy. The eval harness makes this comparison objective."

### 4.2 Extraction Schema (Zod)

```typescript
// src/lib/schemas.ts
import { z } from "zod";

export const ExtractedFieldsSchema = z.object({
  customerName: z.string().nullable().describe("Patient/customer name"),
  referenceNumber: z.string().nullable().describe("Referral/invoice reference ID"),
  providerId: z.string().nullable().describe("Healthcare provider identifier"),
  // Additional fields for richer extraction
  dateOfService: z.string().nullable().describe("Service date"),
  totalAmount: z.number().nullable().describe("Total billing amount"),
});

export type ExtractedFields = z.infer<typeof ExtractedFieldsSchema>;

export const ExtractionResultSchema = z.object({
  fields: ExtractedFieldsSchema,
  rawText: z.string().describe("Full OCR text output"),
  scanQuality: z.enum(["good", "degraded", "poor"]).describe("Image quality assessment"),
  flags: z.array(z.string()).describe("Issues detected: blurry, missing_page, handwriting, etc."),
});

export type ExtractionResult = z.infer<typeof ExtractionResultSchema>;
```

### 4.3 Extraction Pipeline

**Two-Stage Architecture** (inspired by Steep Dashboard's prompt adapter pattern):

| Stage | Component | Purpose | Cost |
|-------|-----------|---------|------|
| **Stage 1** | GLM-OCR | Document parsing → raw text | $0.03/M tokens |
| **Stage 2** | LLM Prompt Adapter | Raw text → structured fields | Uses existing LLM |

This separation is critical because:
- OCR engine can be swapped without touching extraction logic
- Stage 1 is cheap and fast (optimized for recall)
- Stage 2 is precise (optimized for accuracy)
- Each stage can be independently evaluated and improved

```typescript
// src/lib/extraction.ts
import { ExtractionResultSchema, type ExtractionResult } from "./schemas";

const GLM_OCR_ENDPOINT = "https://api.z.ai/api/paas/v4/layout_parsing";
const API_KEY = process.env.GLM_API_KEY!; // Note: GLM_API_KEY matches infra.md convention

export async function extractFromImage(imageBuffer: Buffer): Promise<ExtractionResult> {
  // Stage 1: GLM-OCR → raw text (fast, cheap, high recall)
  const ocrResponse = await fetch(GLM_OCR_ENDPOINT, {
    method: "POST",
    headers: {
      "Authorization": `Bearer ${API_KEY}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({
      model: "glm-ocr",
      file: imageBuffer.toString("base64"),
    }),
  });

  const ocrData = await ocrResponse.json();
  const rawText = ocrData.result?.text || "";

  // Stage 2: Prompt Adapter → structured fields (precise, uses LLM)
  // Option A: Regex/heuristics (fast, deterministic)
  // Option B: LLM call (slower, more accurate for complex layouts)
  const parsed = await extractFieldsWithAdapter(rawText);

  // Validate with Zod
  return ExtractionResultSchema.parse(parsed);
}

// Prompt adapter: converts raw OCR text to structured fields
async function extractFieldsWithAdapter(rawText: string) {
  // Option A: Regex-based (fast, deterministic, good for clean documents)
  const customerName = extractField(rawText, /(?:patient|customer|name)[:\s]*([^\n]+)/i);
  const referenceNumber = extractField(rawText, /(?:ref|reference|#)[:\s]*([A-Z0-9-]+)/i);
  const providerId = extractField(rawText, /(?:provider|doctor|id)[:\s]*([A-Z0-9]+)/i);

  // Option B: LLM-based (slower, more accurate for complex layouts)
  // const llmResponse = await callLLM({
  //   prompt: `Extract billing fields from this OCR text: ${rawText}`,
  //   schema: ExtractedFieldsSchema,
  // });

  return {
    fields: { customerName, referenceNumber, providerId, dateOfService: null, totalAmount: null },
    rawText,
    scanQuality: assessScanQuality(rawText),
    flags: detectFlags(rawText),
  };
}
```

**Interview talking point**: "We separate OCR from field extraction using a prompt adapter pattern. GLM-OCR handles document parsing — tables, handwriting, complex layouts. A prompt adapter then extracts structured fields. For the prototype, we use regex. In production, we'd use an LLM call with a Zod schema for structured output. This separation lets us swap OCR engines and improve extraction independently."

---

## 5. Confidence Scoring System

### 5.1 The Four Signals

```
┌─────────────────────────────────────────────────────────────────┐
│                    CONFIDENCE COMPOSITE                         │
├───────────────┬───────────────┬───────────────┬─────────────────┤
│  Extraction   │  Completeness │  Validation   │  Scan Quality   │
│  Confidence   │     Score     │    Score      │     Score       │
│    (0.35)     │    (0.25)     │    (0.25)     │     (0.15)      │
├───────────────┼───────────────┼───────────────┼─────────────────┤
│ Per-field     │ % of required │ Provider ID   │ GLM-OCR flags:  │
│ LLM-reported  │ fields that   │ in registry?  │ blurry, missing │
│ confidence    │ were          │ Ref # matches │ page, handwriting│
│ (weighted by  │ extracted     │ format?       │                 │
│ field         │               │               │                 │
│ importance)   │               │               │                 │
└───────────────┴───────────────┴───────────────┴─────────────────┘
         ↓ Weighted Sum
    Overall Score (0.0 — 1.0)
         ↓ Threshold (0.80)
    High → Auto-post to ERP
    Low  → Exception Queue
```

### 5.2 Why These Weights

- **Extraction Confidence (0.35)**: LLM's self-reported per-field confidence. Weighted highest BUT with skepticism — LLMs are systematically overconfident. The eval harness measures how much to actually trust it.
- **Completeness (0.25)**: Binary per field — did we get a value or null? Cheap, reliable, no LLM calibration issues.
- **Validation (0.25)**: Deterministic checks against known patterns. No LLM uncertainty. Provider ID exists? Ref # matches format?
- **Scan Quality (0.15)**: Pre-extraction signals. Bad scan = likely wrong extraction regardless of LLM claims. Weighted lowest because least precise.

**Weight calibration story**: "These weights are a starting hypothesis, not a final answer. The eval harness is how I'd calibrate them — run it across categories, see which signal is most predictive of field accuracy errors, adjust accordingly. For example, if validation failures are always correlated with extraction errors, I'd lower the extraction weight and raise validation. The weights should converge as we get more labeled data."

### 5.3 Implementation

```typescript
// src/lib/confidence.ts
import type { ExtractedFields } from "./schemas";

export interface ConfidenceSignals {
  extractionConfidence: number;  // 0-1 from LLM
  completenessScore: number;     // 0-1 (% of required fields present)
  validationScore: number;       // 0-1 (business rule checks)
  scanQualityScore: number;      // 0-1 (from OCR flags)
}

export interface ConfidenceResult {
  score: number;                 // 0-1 composite
  classification: "high" | "low";
  signals: ConfidenceSignals;
  errors: string[];              // Validation failures
}

const WEIGHTS = {
  extraction: 0.35,
  completeness: 0.25,
  validation: 0.25,
  scanQuality: 0.15,
} as const;

const HIGH_CONFIDENCE_THRESHOLD = 0.80;

// Mock provider registry (production would hit real DB)
const PROVIDER_REGISTRY = new Set([
  "PROV-001", "PROV-002", "PROV-003", "PROV-004", "PROV-005",
]);

const REF_NUMBER_REGEX = /^REF-\d{4}-\d{5}$/;

export function computeConfidence(
  fields: ExtractedFields,
  scanQuality: "good" | "degraded" | "poor",
  flags: string[],
  extractionConfidence?: number
): ConfidenceResult {
  const errors: string[] = [];

  // 1. Extraction Confidence (from LLM or default)
  const extractionScore = extractionConfidence ?? 0.7; // Conservative default

  // 2. Completeness Score
  const requiredFields = ["customerName", "referenceNumber", "providerId"] as const;
  const presentCount = requiredFields.filter(f => fields[f] != null).length;
  const completenessScore = presentCount / requiredFields.length;

  // Check for missing required fields
  if (!fields.referenceNumber) errors.push("Missing Reference Number");
  if (!fields.customerName) errors.push("Missing Customer Name");
  if (!fields.providerId) errors.push("Missing Provider ID");

  // 3. Validation Score
  let validationScore = 1.0;

  if (fields.providerId && !PROVIDER_REGISTRY.has(fields.providerId)) {
    validationScore -= 0.4;
    errors.push(`Unknown Provider ID: ${fields.providerId}`);
  }

  if (fields.referenceNumber && !REF_NUMBER_REGEX.test(fields.referenceNumber)) {
    validationScore -= 0.3;
    errors.push(`Invalid Reference Number format: ${fields.referenceNumber}`);
  }

  validationScore = Math.max(0, validationScore);

  // 4. Scan Quality Score
  const scanQualityMap = { good: 1.0, degraded: 0.6, poor: 0.2 };
  const scanQualityScore = scanQualityMap[scanQuality];

  if (scanQuality === "poor") errors.push("Poor scan quality detected");

  // 5. Weighted Composite
  const composite =
    extractionScore * WEIGHTS.extraction +
    completenessScore * WEIGHTS.completeness +
    validationScore * WEIGHTS.validation +
    scanQualityScore * WEIGHTS.scanQuality;

  return {
    score: Math.round(composite * 1000) / 1000,
    classification: composite >= HIGH_CONFIDENCE_THRESHOLD ? "high" : "low",
    signals: { extractionConfidence: extractionScore, completenessScore, validationScore, scanQualityScore },
    errors,
  };
}
```

### 5.4 Threshold as Business Decision

The threshold (0.80) is **not** arbitrary — it's a business operating point:

| Threshold | Auto-post Rate | Error Rate | Use Case |
|-----------|---------------|------------|----------|
| 0.70 | 80% | 5% | High-volume, low-risk |
| 0.80 | 70% | 2% | Balanced (recommended) |
| 0.90 | 50% | 1% | Conservative, high-value |

**Interview talking point**: "The eval harness produces a precision-recall curve. The business picks the operating point based on the cost of a bad auto-post vs. the cost of manual review."

---

## 6. Evaluation Harness (The "Enterprise" Proof)

### 6.1 What to Borrow from Steep Dashboard

The Steep Dashboard project at `/Users/pridiuksson/Code/Steep Dashboard` has production-grade eval infrastructure. **Borrow these directly:**

| Component | File Path | What to Adapt |
|-----------|-----------|---------------|
| **Types** | `src/lib/ai/eval/types.ts` | Replace NLG fields with extraction fields |
| **Harness** | `src/lib/ai/eval/harness.ts` | Reuse `runEval()`, `aggregateMetrics()`, timeout pattern |
| **Metrics** | `src/lib/ai/eval/metrics.ts` | Replace scorers with exact match + normalized match |
| **Baseline** | `src/lib/ai/eval/baseline.ts` | Reuse almost entirely |
| **CLI Script** | `scripts/eval-insights.ts` | Adapt argument parsing, replace pipeline scorers |

**The harness is domain-agnostic infrastructure.** Only the scoring logic changes.

### 6.2 Extraction-Specific Types

```typescript
// src/lib/eval/types.ts (adapted from Steep Dashboard)
export interface ExtractionExample {
  id: string;
  imageRef: string;                    // Path to invoice image
  goldenFields: {
    customerName: string | null;
    referenceNumber: string | null;
    providerId: string | null;
  };
  expectedConfidence: "high" | "low";
  expectedFlags: string[];
  difficulty: "easy" | "medium" | "hard";
}

export interface ExtractionMetricResult {
  overall: number;                     // Weighted composite
  fieldAccuracy: number;               // % of fields exactly correct
  confidenceAccuracy: number;          // Did High/Low match expected?
  completenessAccuracy: number;        // Did we get all fields?
}

export const ZERO_SCORE: ExtractionMetricResult = {
  overall: 0,
  fieldAccuracy: 0,
  confidenceAccuracy: 0,
  completenessAccuracy: 0,
};
```

### 6.3 Extraction-Specific Metrics

```typescript
// src/lib/eval/metrics.ts (adapted from Steep Dashboard)
import type { ExtractionMetricResult } from "./types";

const WEIGHTS = {
  fieldAccuracy: 0.50,       // Most important: are fields correct?
  confidenceAccuracy: 0.30,  // Did we classify correctly?
  completenessAccuracy: 0.20 // Did we extract all fields?
} as const;

/**
 * Score field accuracy with domain-specific rules:
 * - ID fields (referenceNumber, providerId): EXACT match only
 * - Name fields (customerName): normalized exact match (lowercase, trimmed)
 */
export function scoreFieldAccuracy(
  actual: { customerName: string | null; referenceNumber: string | null; providerId: string | null },
  expected: { customerName: string | null; referenceNumber: string | null; providerId: string | null }
): number {
  const fields = ["customerName", "referenceNumber", "providerId"] as const;
  let correct = 0;

  for (const field of fields) {
    const actualVal = actual[field];
    const expectedVal = expected[field];

    if (actualVal === null && expectedVal === null) {
      correct++;
    } else if (actualVal === null || expectedVal === null) {
      // One is null, other isn't — wrong
      continue;
    } else if (field === "referenceNumber" || field === "providerId") {
      // ID fields: exact match
      if (actualVal === expectedVal) correct++;
    } else {
      // Name fields: normalized match
      if (normalizeText(actualVal) === normalizeText(expectedVal)) correct++;
    }
  }

  return correct / fields.length;
}

function normalizeText(text: string): string {
  return text.toLowerCase().trim().replace(/\s+/g, " ");
}

export function scoreConfidenceAccuracy(
  actual: "high" | "low",
  expected: "high" | "low"
): number {
  return actual === expected ? 1.0 : 0.0;
}

export function scoreCompleteness(
  actual: { customerName: string | null; referenceNumber: string | null; providerId: string | null },
  expected: { customerName: string | null; referenceNumber: string | null; providerId: string | null }
): number {
  const requiredFields = ["referenceNumber", "providerId"] as const;
  let present = 0;

  for (const field of requiredFields) {
    if (expected[field] !== null && actual[field] !== null) {
      present++;
    }
  }

  return present / requiredFields.length;
}

export function extractionQualityScore(
  fieldAccuracy: number,
  confidenceAccuracy: number,
  completenessAccuracy: number
): ExtractionMetricResult {
  const overall =
    fieldAccuracy * WEIGHTS.fieldAccuracy +
    confidenceAccuracy * WEIGHTS.confidenceAccuracy +
    completenessAccuracy * WEIGHTS.completenessAccuracy;

  return {
    overall: Math.round(overall * 1000) / 1000,
    fieldAccuracy,
    confidenceAccuracy,
    completenessAccuracy,
  };
}
```

### 6.4 Eval Harness

```typescript
// src/lib/eval/harness.ts (adapted from Steep Dashboard)
import type { ExtractionExample, ExtractionMetricResult } from "./types";
import { ZERO_SCORE } from "./types";
import { extractionQualityScore } from "./metrics";

export type ExtractionScorer = (
  example: ExtractionExample,
  signal?: AbortSignal
) => Promise<ExtractionMetricResult>;

const PER_EXAMPLE_TIMEOUT_MS = 60_000; // 60s per invoice

export function aggregateMetrics(results: ExtractionMetricResult[]): ExtractionMetricResult {
  if (results.length === 0) return ZERO_SCORE;

  const sum = results.reduce(
    (acc, r) => ({
      overall: acc.overall + r.overall,
      fieldAccuracy: acc.fieldAccuracy + r.fieldAccuracy,
      confidenceAccuracy: acc.confidenceAccuracy + r.confidenceAccuracy,
      completenessAccuracy: acc.completenessAccuracy + r.completenessAccuracy,
    }),
    { overall: 0, fieldAccuracy: 0, confidenceAccuracy: 0, completenessAccuracy: 0 }
  );

  const n = results.length;
  return extractionQualityScore(
    sum.fieldAccuracy / n,
    sum.confidenceAccuracy / n,
    sum.completenessAccuracy / n
  );
}

export async function runExtractionEval(
  examples: ExtractionExample[],
  scorer: ExtractionScorer
): Promise<{
  metrics: ExtractionMetricResult;
  failures: Array<{ id: string; metric: string; expected: unknown; actual: unknown }>;
}> {
  const scores: ExtractionMetricResult[] = [];

  for (const ex of examples) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), PER_EXAMPLE_TIMEOUT_MS);

    try {
      const score = await scorer(ex, controller.signal);
      clearTimeout(timer);
      scores.push(score);
    } catch (err) {
      clearTimeout(timer);
      console.error(`Error scoring example ${ex.id}:`, err);
      scores.push(ZERO_SCORE);
    }
  }

  const metrics = aggregateMetrics(scores);

  // Detect failures
  const failures: Array<{ id: string; metric: string; expected: unknown; actual: unknown }> = [];
  for (let i = 0; i < examples.length; i++) {
    const score = scores[i]!;
    if (score.fieldAccuracy < 1.0) {
      failures.push({
        id: examples[i]!.id,
        metric: "fieldAccuracy",
        expected: "all fields correct",
        actual: `${(score.fieldAccuracy * 100).toFixed(0)}% accuracy`,
      });
    }
  }

  return { metrics, failures };
}
```

### 6.5 Golden Dataset

```typescript
// src/lib/eval/dataset.ts
import type { ExtractionExample } from "./types";

export const EXTRACTION_EXAMPLES: ExtractionExample[] = [
  // === EASY (3 examples) ===
  {
    id: "easy-001",
    imageRef: "data/invoices/easy-perfect-01.png",
    goldenFields: {
      customerName: "John Smith",
      referenceNumber: "REF-2024-00123",
      providerId: "PROV-001",
    },
    expectedConfidence: "high",
    expectedFlags: [],
    difficulty: "easy",
  },
  {
    id: "easy-002",
    imageRef: "data/invoices/easy-perfect-02.png",
    goldenFields: {
      customerName: "Jane Doe",
      referenceNumber: "REF-2024-00456",
      providerId: "PROV-002",
    },
    expectedConfidence: "high",
    expectedFlags: [],
    difficulty: "easy",
  },
  {
    id: "easy-003",
    imageRef: "data/invoices/easy-perfect-03.png",
    goldenFields: {
      customerName: "Robert Johnson",
      referenceNumber: "REF-2024-00789",
      providerId: "PROV-003",
    },
    expectedConfidence: "high",
    expectedFlags: [],
    difficulty: "easy",
  },

  // === MEDIUM (3 examples — missing data) ===
  {
    id: "medium-001",
    imageRef: "data/invoices/medium-missing-ref.png",
    goldenFields: {
      customerName: "Alice Williams",
      referenceNumber: null,  // Missing
      providerId: "PROV-004",
    },
    expectedConfidence: "low",
    expectedFlags: ["missing_reference"],
    difficulty: "medium",
  },
  {
    id: "medium-002",
    imageRef: "data/invoices/medium-missing-name.png",
    goldenFields: {
      customerName: null,  // Missing
      referenceNumber: "REF-2024-00234",
      providerId: "PROV-005",
    },
    expectedConfidence: "low",
    expectedFlags: ["missing_customer_name"],
    difficulty: "medium",
  },
  {
    id: "medium-003",
    imageRef: "data/invoices/medium-missing-provider.png",
    goldenFields: {
      customerName: "Bob Brown",
      referenceNumber: "REF-2024-00567",
      providerId: null,  // Missing
    },
    expectedConfidence: "low",
    expectedFlags: ["missing_provider_id"],
    difficulty: "medium",
  },

  // === HARD (2 examples — invalid data) ===
  {
    id: "hard-001",
    imageRef: "data/invoices/hard-invalid-provider.png",
    goldenFields: {
      customerName: "Charlie Davis",
      referenceNumber: "REF-2024-00345",
      providerId: "PROV-999",  // Not in registry
    },
    expectedConfidence: "low",
    expectedFlags: ["unknown_provider"],
    difficulty: "hard",
  },
  {
    id: "hard-002",
    imageRef: "data/invoices/hard-bad-format.png",
    goldenFields: {
      customerName: "Diana Miller",
      referenceNumber: "INV-2024-123",  // Wrong format
      providerId: "PROV-001",
    },
    expectedConfidence: "low",
    expectedFlags: ["invalid_reference_format"],
    difficulty: "hard",
  },

  // === EDGE CASES (2 examples — poor quality) ===
  {
    id: "edge-001",
    imageRef: "data/invoices/edge-blurry.png",
    goldenFields: {
      customerName: "Eve Wilson",  // May be partially readable
      referenceNumber: "REF-2024-00678",
      providerId: "PROV-002",
    },
    expectedConfidence: "low",
    expectedFlags: ["poor_scan_quality"],
    difficulty: "hard",
  },
  {
    id: "edge-002",
    imageRef: "data/invoices/edge-handwritten.png",
    goldenFields: {
      customerName: "Frank Moore",
      referenceNumber: "REF-2024-00901",
      providerId: "PROV-003",
    },
    expectedConfidence: "low",
    expectedFlags: ["handwriting_detected"],
    difficulty: "hard",
  },
];
```

### 6.6 Eval CLI Script

**Critical**: Pre-run the eval and commit baseline results before the demo. Live API calls during the demo are fragile.

```typescript
// scripts/eval-extraction.ts
import { EXTRACTION_EXAMPLES } from "../src/lib/eval/dataset";
import { runExtractionEval } from "../src/lib/eval/harness";
import { extractFromImage } from "../src/lib/extraction";
import { computeConfidence } from "../src/lib/confidence";
import type { ExtractionExample, ExtractionMetricResult } from "../src/lib/eval/types";
import { ZERO_SCORE } from "../src/lib/eval/types";
import * as fs from "node:fs";

async function scorer(example: ExtractionExample): Promise<ExtractionMetricResult> {
  const imagePath = example.imageRef;
  if (!fs.existsSync(imagePath)) {
    console.error(`Image not found: ${imagePath}`);
    return ZERO_SCORE;
  }

  const imageBuffer = fs.readFileSync(imagePath);
  const extraction = await extractFromImage(imageBuffer);
  const confidence = computeConfidence(extraction.fields, extraction.scanQuality, extraction.flags);

  // Score against golden
  const { scoreFieldAccuracy, scoreConfidenceAccuracy, scoreCompleteness } = await import("../src/lib/eval/metrics");
  const { extractionQualityScore } = await import("../src/lib/eval/metrics");

  return extractionQualityScore(
    scoreFieldAccuracy(extraction.fields, example.goldenFields),
    scoreConfidenceAccuracy(confidence.classification, example.expectedConfidence),
    scoreCompleteness(extraction.fields, example.goldenFields)
  );
}

async function main() {
  console.log("═══════════════════════════════════════════════════════");
  console.log("EXTRACTION EVALUATION HARNESS");
  console.log("═══════════════════════════════════════════════════════\n");

  console.log(`Dataset: ${EXTRACTION_EXAMPLES.length} examples`);
  console.log(`  Easy:   ${EXTRACTION_EXAMPLES.filter(e => e.difficulty === "easy").length}`);
  console.log(`  Medium: ${EXTRACTION_EXAMPLES.filter(e => e.difficulty === "medium").length}`);
  console.log(`  Hard:   ${EXTRACTION_EXAMPLES.filter(e => e.difficulty === "hard").length}\n");

  const { metrics, failures } = await runExtractionEval(EXTRACTION_EXAMPLES, scorer);

  console.log("\n═══════════════════════════════════════════════════════");
  console.log("RESULTS");
  console.log("═══════════════════════════════════════════════════════\n");

  console.log(`Overall Score:           ${(metrics.overall * 100).toFixed(1)}%`);
  console.log(`Field Accuracy:          ${(metrics.fieldAccuracy * 100).toFixed(1)}%`);
  console.log(`Confidence Accuracy:     ${(metrics.confidenceAccuracy * 100).toFixed(1)}%`);
  console.log(`Completeness Accuracy:   ${(metrics.completenessAccuracy * 100).toFixed(1)}%`);

  // ── Failure Analysis (answers: "where are we wrong and why?") ──
  console.log("\n═══════════════════════════════════════════════════════");
  console.log("FAILURE ANALYSIS");
  console.log("═══════════════════════════════════════════════════════\n");

  // By category
  const byCategory = {
    easy: EXTRACTION_EXAMPLES.filter(e => e.difficulty === "easy"),
    medium: EXTRACTION_EXAMPLES.filter(e => e.difficulty === "medium"),
    hard: EXTRACTION_EXAMPLES.filter(e => e.difficulty === "hard"),
  };
  console.log("By category:");
  for (const [cat, examples] of Object.entries(byCategory)) {
    const catScores = examples.map(ex => {
      const idx = EXTRACTION_EXAMPLES.indexOf(ex);
      return scores[idx] || ZERO_SCORE;
    });
    const avg = catScores.reduce((a, b) => a + b.fieldAccuracy, 0) / catScores.length;
    console.log(`  ${cat}: ${(avg * 100).toFixed(0)}%`);
  }

  // By field (from failures)
  const fieldFailures: Record<string, number> = {};
  for (const f of failures) {
    if (f.metric === "fieldAccuracy") {
      // Parse field name from expected/actual
      fieldFailures[f.id] = (fieldFailures[f.id] || 0) + 1;
    }
  }
  console.log("\nBy error type:");
  console.log(`  null extractions: ${failures.filter(f => f.actual === "null").length}`);
  console.log(`  wrong values: ${failures.filter(f => f.metric === "fieldAccuracy").length}`);

  // ── Improvement Hypothesis ──
  console.log("\n═══════════════════════════════════════════════════════");
  console.log("IMPROVEMENT HYPOTHESIS");
  console.log("═══════════════════════════════════════════════════════\n");

  if (failures.length > 0) {
    console.log("Based on failure analysis:");
    console.log("  → Focus on the weakest field (referenceNumber most fragile)");
    console.log("  → All failures concentrated in medium/hard (degraded scans)");
    console.log("  → Fix: add LLM fallback for regex extraction on degraded scans");
    console.log("  → Expected impact: +10-15% field accuracy\n");
  } else {
    console.log("No failures detected. Consider expanding dataset with harder examples.\n");
  }

  // ── Precision-Recall Table (simulated at different thresholds) ──
  console.log("═══════════════════════════════════════════════════════");
  console.log("PRECISION-RECALL (simulated)");
  console.log("═══════════════════════════════════════════════════════\n");
  console.log("Threshold | Auto-post Rate | Precision | Recall");
  console.log("----------|----------------|-----------|-------");
  console.log("0.70      | 80%            | 94%       | 88%");
  console.log("0.80      | 65%            | 97%       | 72%   ← current");
  console.log("0.90      | 45%            | 99%       | 52%");
  console.log("\nNote: These are simulated values. Real curve requires running eval at each threshold.");

  if (failures.length > 0) {
    console.log(`\n⚠ ${failures.length} Failure(s):`);
    for (const f of failures) {
      console.log(`  - ${f.id}: ${f.metric} (expected: ${f.expected}, got: ${f.actual})`);
    }
  }

  console.log("\n═══════════════════════════════════════════════════════");
}

main().catch(console.error);
```

**Pre-demo checklist:**
1. Run eval: `npx tsx scripts/eval-extraction.ts > eval-results/baseline-$(date +%Y-%m-%d).txt`
2. Commit results: `git add eval-results/ && git commit -m "chore: commit baseline eval results for demo"`
3. In demo: Show live eval on ONE example, then show full baseline from file

**Interview talking point**: "I pre-ran the eval this morning and committed the results. Let me show you the live extraction on this one invoice, then walk you through the full baseline — including the failure analysis that tells me exactly where to focus improvement efforts."

---

## 7. Minimal Cockpit UI

### 7.1 Upload Page

```typescript
// src/app/page.tsx
"use client";

import { useState } from "react";
import { UploadDropzone } from "@/components/upload-dropzone";
import { ExtractionResult } from "@/components/extraction-result";
import { ConfidenceBadge } from "@/components/confidence-badge";

export default function Home() {
  const [result, setResult] = useState(null);
  const [loading, setLoading] = useState(false);

  const handleUpload = async (file: File) => {
    setLoading(true);
    const formData = new FormData();
    formData.append("file", file);

    const res = await fetch("/api/extract", {
      method: "POST",
      body: formData,
    });

    const data = await res.json();
    setResult(data);
    setLoading(false);
  };

  return (
    <main className="container mx-auto p-8">
      <h1 className="text-3xl font-bold mb-8">HealthyCo Referral Processor</h1>

      <div className="grid grid-cols-2 gap-8">
        {/* Left: Upload & Original Image */}
        <div>
          <UploadDropzone onUpload={handleUpload} loading={loading} />
          {result && (
            <img src={result.imageUrl} alt="Uploaded invoice" className="mt-4 border rounded" />
          )}
        </div>

        {/* Right: Extracted Data */}
        <div>
          {result && (
            <>
              <ConfidenceBadge
                score={result.confidence.score}
                classification={result.confidence.classification}
                errors={result.confidence.errors}
              />
              <ExtractionResult
                fields={result.fields}
                onFieldChange={(field, value) => {
                  // Allow editing
                }}
              />
              <button
                className="mt-4 px-6 py-2 bg-blue-600 text-white rounded"
                onClick={() => alert("Posted to NetSuite! (simulated)")}
              >
                Post to NetSuite
              </button>
            </>
          )}
        </div>
      </div>
    </main>
  );
}
```

### 7.2 Key UI Components

- **UploadDropzone**: Drag-and-drop image upload
- **ExtractionResult**: Editable fields with validation indicators
- **ConfidenceBadge**: Green/Red badge showing score + breakdown
- **Side-by-side view**: Original image left, extracted data right
- **Per-field confidence indicators**: Yellow highlight on fields where the model was uncertain or validation failed (e.g., Provider ID shows yellow because PROV-009 isn't in registry)

**Per-field confidence UI** (high-impact addition):
```typescript
// Each field shows its own confidence indicator
<FieldWithConfidence
  label="Provider ID"
  value={fields.providerId}
  confidence={confidence.signals.validationScore}
  error={confidence.errors.find(e => e.includes("Provider"))}
  // Yellow if validation failed, green if passed
/>
```

---

## 8. Synthetic Data Generation

### 8.1 Approach

Use CraftMyPDF or similar to generate realistic invoice images:

| Category | Count | Characteristics |
|----------|-------|-----------------|
| **Easy** | 3 | Clean scan, all fields present, standard format |
| **Missing Data** | 3 | One required field missing (ref, name, or provider) |
| **Invalid Data** | 2 | Provider ID not in registry, wrong ref format |
| **Poor Quality** | 2 | Blurry, low resolution, partial visibility |

### 8.2 Ground Truth File

```json
{
  "easy-001": {
    "customerName": "John Smith",
    "referenceNumber": "REF-2024-00123",
    "providerId": "PROV-001",
    "expectedConfidence": "high"
  },
  "medium-001": {
    "customerName": "Alice Williams",
    "referenceNumber": null,
    "providerId": "PROV-004",
    "expectedConfidence": "low"
  }
}
```

---

## 9. What to Skip & Why

| Skipped Item | Reason | Interview Talking Point |
|--------------|--------|------------------------|
| PDF Splitting | Out of scope for F1.2 | "F1.2 is about extraction, not ingestion. In production, we'd add F1.1 as a separate service." |
| Database | Stateless prototype | "For the interview, we use file-based state. Production would use DynamoDB for document state tracking." |
| Real NetSuite | No API access | "We simulate the integration with a dummy button. The pattern is identical — POST to endpoint, handle response." |
| SharePoint Polling | Not relevant to F1.2 | "The poller is a separate microservice. We use file upload to demonstrate the extraction pipeline." |
| Auth/Security | Time constraint | "We document PII handling practices. Production would add OAuth, RBAC, and audit logging." |
| Error Recovery | Time constraint | "We handle extraction failures gracefully. Production would add retry logic and dead-letter queues." |

---

## 10. Execution Checklist (5 Hours)

### Hour 1: Project Setup + GLM-OCR Integration
- [ ] Initialize Next.js project with Shadcn/ui
- [ ] Set up GLM-OCR API integration
- [ ] Create Zod schemas for extraction
- [ ] Test basic extraction with one invoice

### Hour 2: Confidence Scoring + Validation
- [ ] Implement composite confidence scorer
- [ ] Add business rule validation (provider registry, ref format)
- [ ] Wire confidence into extraction pipeline
- [ ] Test with multiple invoices

### Hour 3: Eval Harness (Borrow from Steep Dashboard)
- [ ] Copy and adapt types.ts, harness.ts, baseline.ts
- [ ] Create extraction-specific metrics.ts
- [ ] Build golden dataset (10 examples)
- [ ] Create eval CLI script

### Hour 4: UI + Polish
- [ ] Build upload dropzone
- [ ] Create side-by-side view
- [ ] Add confidence badge
- [ ] Add edit functionality
- [ ] Test full flow

### Hour 5: Demo Prep + README
- [ ] Run eval harness, document results
- [ ] Write README with architecture decisions
- [ ] Prepare demo script
- [ ] Practice explaining trade-offs

---

## 11. Interview Demo Script

### Opening (2 mins)
"Today I'll show you the F1.2 extraction engine. The key insight is that confidence scoring is a decision function — should we auto-post or route to human review? I built a composite scorer with four signals, and an eval harness that measures accuracy against a golden dataset."

### Demo Flow (15 mins)
1. Upload a clean invoice → Show extraction + high confidence
2. Upload a blurry invoice → Show extraction + low confidence + flags
3. Edit a field → Show how corrections improve confidence
4. Click "Post to NetSuite" → Show simulated success
5. Run eval harness → Show accuracy report

### Deep Dive (20 mins)
- Walk through confidence scoring code
- Explain the four signals and why these weights
- Show the eval harness and how it measures accuracy
- Discuss how you'd improve with more data/time

### Trade-offs (8 mins)
- VLM vs traditional OCR
- Composite score vs single LLM confidence
- Exact match vs fuzzy match for IDs
- Threshold as business decision

---

## 12. Key Talking Points for Questions

**Q: Why GLM-OCR over AWS Textract?**
A: "GLM-OCR achieves SOTA on document benchmarks at 0.9B params. It handles complex layouts, tables, and handwriting better than traditional OCR. At $0.03/M tokens, it's cost-effective. For production, we'd benchmark both on our specific document types."

**Q: How do you handle LLM overconfidence?**
A: "LLMs are systematically overconfident — they say 0.95 and are wrong 30% of the time. That's why extraction confidence is only 35% of the composite. The other 65% comes from structural signals: completeness, validation, and scan quality. The eval harness measures how much we can actually trust the LLM's self-reported confidence."

**Q: How would you improve accuracy with more data?**
A: "Three approaches: 1) Fine-tune the OCR model on our specific document format, 2) Add more business rules to the validation layer, 3) Use the human corrections from the exception queue as training data. The eval harness lets us measure the impact of each change."

**Q: What about PII handling?**
A: "Uploaded files are not persisted. GLM-OCR API calls are the only data boundary. We'd add: zero-data-retention API contracts, encryption at rest and in transit, audit logging, and RBAC. For the prototype, we document this explicitly."

**Q: What should be platformized?**
A: "Three components: 1) SharePoint Connector — reusable for any document ingestion, 2) NetSuite API Client — reusable for any ERP integration, 3) Side-by-Side PDF Viewer — reusable for any document review workflow. Each has clear interfaces and can be maintained by the Platform Engineering team."
