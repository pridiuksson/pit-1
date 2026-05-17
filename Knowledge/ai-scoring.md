High-Level Overview: Confidence Scoring for F1.2

### The Core Insight

Confidence scoring in F1.2 is not one number — it's a **decision function** that answers: "Should this referral be auto-posted to the ERP, or does it need a human?" That decision has direct financial consequences (a bad auto-post = a billing error in NetSuite). So the scoring system needs to be both *accurate* and *auditable*.

### How Confidence Scoring Works

The system computes a composite confidence score from four independent signals:

```
┌─────────────────────────────────────────────────────┐
│                Confidence Composite                  │
├──────────────┬──────────────┬───────────────┬────────┤
│  Extraction  │  Completeness│  Validation   │  Scan  │
│  Confidence  │     Score    │    Score      │ Quality│
│    (0.35)    │    (0.25)    │    (0.25)     │ (0.15) │
├──────────────┼──────────────┼───────────────┼────────┤
│ LLM-reported │ % of required│ Known provider│ LLM    │
│ per-field    │ fields that  │ ID? Valid ref │ flags: │
│ confidence   │ were         │ format? Valid │ bad    │
│ (weighted by │ extracted    │ cost center?  │ scan,  │
│ field        │              │               │ blurry │
│ importance)  │              │               │        │
└──────────────┴──────────────┴───────────────┴────────┘
         ↓ Weighted sum
    Overall Confidence (0-1)
         ↓ Threshold
    High (≥0.80) → Auto-post to ERP
    Low  (<0.80) → Route to Exception Queue
```

**Why these weights:**

- **Extraction confidence (0.35)**: The LLM's self-reported confidence per field, weighted by field importance (Reference Number > Provider ID > Customer Name). But — and this is critical — LLMs are systematically overconfident. They say "0.95" and are wrong 30% of the time. So extraction confidence is *one input*, not the whole answer. The eval harness (Deliverable 4) will tell you how much to actually trust it.

- **Completeness (0.25)**: Binary per field — did the LLM return a value, or `null`? If Reference Number is missing, that's a hard fail regardless of other scores. This signal is cheap, reliable, and doesn't depend on LLM calibration.

- **Validation (0.25)**: Does the extracted data match known patterns? Provider ID exists in the registry. Reference Number matches the expected format (e.g., `REF-YYYY-NNNNN`). Cost center is valid. These are deterministic checks — no LLM uncertainty. For the prototype, use a hardcoded registry/mock. In production, this hits the real provider database.

- **Scan quality (0.15)**: The LLM flags issues like `bad_scan`, `blurry`, `missing_page`, `handwriting`. These are pre-extraction signals — if the scan is bad, the extraction is likely wrong regardless of what the LLM reports. Weighted lowest because it's the least precise signal.

**The threshold (0.80) is a business decision, not a technical one.** The eval harness produces a precision-recall curve: at threshold 0.70, you auto-post 80% of referrals but 5% are wrong; at 0.90, you auto-post 50% but only 1% are wrong. The business picks their operating point based on the cost of a bad post vs. the cost of manual review.

---

## Deliverables in Execution Order

### Deliverable 1: Working Extractor + First Labeled Examples

**Goal**: A pipeline that takes a PDF/image and returns structured billing fields with per-field confidence. Simultaneously, start building the labeled dataset.

**What to build:**
- Next.js app with single page: drag-drop upload → API call → results display
- API route: receive file → Claude native PDF support → structured JSON extraction
- Zod schema for extraction result validation
- shadcn UI showing extracted fields with confidence indicators and flags

**What to borrow from Steep Dashboard:**
- The single-page architecture pattern (upload → API → React state → render)
- Zod schema validation on LLM output
- The `maxDuration` and body size config patterns

**In parallel**: Label 10-15 referral documents. Each label includes: correct field values, expected confidence level (High/Low), known quality flags. Start with the documents you have — even 5 labeled examples lets you validate the extractor on Day 1.

**Data handling**: Uploaded files are not persisted. Claude API calls are the only data boundary. Document this explicitly — for a healthcare system, even a prototype needs to state its PII posture.

**Source for validation rules**: For the prototype, use a hardcoded provider registry (array of known provider IDs) and regex patterns for reference numbers. Document that production would hit the real provider database.

**Done when**: You can upload a referral PDF and see extracted fields with confidence scores in the UI.

---

### Deliverable 2: Confidence Scoring Layer

**Goal**: Transform raw per-field confidence into a composite score that makes the auto-post vs. human-review decision.

**What to build:**
- `lib/confidence.ts`: Composite scorer with the four signals above
- Validation checks: provider ID lookup, reference number format, cost center validation
- `classifyConfidence(score: number): "high" | "low"` with configurable threshold
- Wire into the UI: show the composite score, the breakdown by signal, and the classification

**What to borrow from Steep Dashboard:**
- The weighted composite pattern from `eval/metrics.ts` (different weights, same structure)
- The "field repurposing" concept — different signals mapped to a common scale

**Key design decision**: The composite scorer is a pure function. No side effects, no LLM calls. This makes it testable, auditable, and swappable. If the business changes the weights or threshold, you change a config object, not pipeline code.

**Done when**: Every extraction result shows a composite confidence score, a breakdown by signal, and a High/Low classification.

---

### Deliverable 3: Labeled Eval Dataset

**Goal**: A dataset of labeled referral documents that the eval harness can run against.

**What to build:**
- `eval/dataset.ts`: 15-20 labeled examples as TypeScript constants
- Each example: `{ id, documentRef, goldenFields, expectedConfidence, expectedFlags }`
- `eval/types.ts`: `ExtractionExample`, `ExtractionResult`, `MetricResult` types

**What to borrow from Steep Dashboard:**
- The `EvalExample` type structure (golden labels alongside input)
- The dataset module pattern (exported arrays of labeled examples)
- The `ZERO_SCORE` constant for error fallbacks

**Dataset composition** (aim for coverage of failure modes):
- 5 "easy" referrals: clean scans, all fields present, standard format
- 5 "medium" referrals: slightly degraded scans, one field ambiguous
- 5 "hard" referrals: bad scans, missing fields, unusual formats
- 5 edge cases: multi-page referrals, handwriting, non-standard provider

**HIPAA note**: Use de-identified documents or synthetic referrals derived from real templates. If using real documents, ensure de-identification before they enter the eval dataset. Document the policy.

**Done when**: You have 15+ labeled examples covering easy, medium, hard, and edge-case referrals.

---

### Deliverable 4: Eval Harness

**Goal**: A script that runs the extraction pipeline against the labeled dataset, scores results, and prints a report.

**What to build:**
- `scripts/eval-extraction.ts`: CLI entry point
- `eval/metrics.ts`: Scoring functions
  - ID fields (Reference Number, Provider ID): **exact match only**. Binary. A partially correct reference number is a billing error, not a near-miss.
  - Name fields (Customer Name): normalized exact match (lowercase, trimmed, collapsed whitespace)
  - Confidence accuracy: "did the High/Low classification match the expected label?"
- `eval/harness.ts`: `runEval()` — iterate examples, call extraction, score, aggregate
- Report: per-example scores + aggregate field accuracy + confidence classification accuracy

**What to borrow from Steep Dashboard:**
- The `runEval()` harness pattern (iterate → score → aggregate → report failures)
- The `EvalScorer` abstraction (caller-supplied function, harness is pipeline-agnostic)
- The per-example timeout pattern (AbortController, 30-90s per example)
- The `ZERO_SCORE` fallback on error
- The failure detection (flag examples where any metric < threshold)
- The stdout report format (table with per-field accuracy)

**What NOT to borrow:**
- NLG-specific metrics (signal clusters, summary quality heuristics) — wrong domain
- Baseline persistence — save this for D5 if time allows
- Capture system — save this for D5 if time allows
- Peer generator — real documents, not synthetic

**Done when**: `npx tsx scripts/eval-extraction.ts` runs all labeled examples and prints a per-field accuracy report.

---

### Deliverable 5: Regression Detection (Optional — if D1-D4 are solid)

**Goal**: Persist eval results and detect regressions across runs.

**What to build:**
- `eval/baseline.ts`: Save/load baseline results to JSON files
- `scripts/check-extraction-regression.ts`: Compare current vs. previous, flag drops
- Optional: GitHub Action that runs eval on PR

**What to borrow from Steep Dashboard:**
- The baseline persistence pattern (JSON files per model, git-committed)
- The regression checker pattern (load two most recent, compare deltas, fail on threshold)
- The `::warning::` GitHub annotation pattern

**Cut line**: If time is tight, D5 is the first to cut. D4's eval harness alone is sufficient to demonstrate quality thinking. D5 adds polish.

**Done when**: Running eval twice produces a diff showing which fields regressed.

---

## What Impresses in an Interview

Three things that separate "good candidate" from "this person has shipped things":

**1. Skepticism about LLM confidence.** Don't just use the LLM's self-reported confidence — acknowledge it's miscalibrated, weight it lower than structural signals (completeness, validation), and build the eval harness to measure how much you can actually trust it.

**2. Threshold justification.** Don't just say "configurable threshold" — show the precision-recall curve from the eval harness and explain: "At 0.80, we auto-post 70% of referrals with 2% error rate. The business picks the operating point."

**3. HIPAA awareness.** Even one sentence — "uploaded files are not persisted; Claude API calls are the only data boundary; eval dataset uses de-identified documents" — shows you've shipped in regulated environments.

---

## What to Borrow From Steep Dashboard (Copy-Paste Ready)

| Component | Steep Dashboard path | What to adapt |
|-----------|---------------------|---------------|
| Eval types | `src/lib/ai/eval/types.ts` | Replace NLG fields with extraction fields |
| Harness | `src/lib/ai/eval/harness.ts` | Reuse `runEval()`, `aggregateMetrics()`, timeout pattern |
| Metrics structure | `src/lib/ai/eval/metrics.ts` | Replace scorers with exact match + normalized match |
| Dataset pattern | `src/lib/ai/eval/dataset.ts` | Same structure, different data |
| Baseline persistence | `src/lib/ai/eval/baseline.ts` | Reuse almost entirely |
| Eval CLI script | `scripts/eval-insights.ts` | Adapt argument parsing, replace pipeline scorers |
| Regression checker | `scripts/check-eval-regression.ts` | Reuse almost entirely |
| Skill file | `.claude/skills/eval/SKILL.md` | Adapt for extraction eval |

The harness, baseline, and regression checker are **domain-agnostic infrastructure**. The scoring logic is the only thing that changes. That's the whole point of the pattern — the harness doesn't care whether you're scoring NLG quality or field extraction accuracy.
