# Eval Harness

> **Status**: Scaffold — content planned but eval harness not yet built (MUL-10, MUL-12 pending).
> Sections marked ⏳ will be verified after the eval harness is implemented.

## Ground Truth Format

```jsonc
// ground_truth.json
[
  {
    "id": "invoice-001",
    "file": "synthetic-invoices/perfect-001.png",
    "expected": {
      "customerName": "Acme Corp",
      "referenceNumber": "REF-2024-00001",
      "providerId": "PROV-001"
    },
    "expectedConfidence": "high",
    "category": "perfect"  // perfect | missing-data | invalid-data | blurry
  }
]
```

## Scoring Metrics

| Field | Match Strategy | Rationale |
|-------|---------------|-----------|
| `referenceNumber` | Exact match | A partial ref number is a billing error |
| `providerId` | Exact match | Must match registry exactly |
| `customerName` | Normalized exact match | Lowercase, trimmed, collapsed whitespace |

### Composite Score

Per-example accuracy = average of per-field scores.
Overall accuracy = average across all examples.

## Running Evals

⏳ **Commands below are planned — verify paths after eval harness is built (MUL-10).**

```bash
# Run full eval against golden dataset
npx tsx scripts/eval-extraction.ts

# Run with specific model
npx tsx scripts/eval-extraction.ts --model gpt-4o

# Check for regression against previous baseline
npx tsx scripts/check-regression.ts --threshold -0.10
```

## Regression Detection

_Implemented in D5 (optional). See `Knowledge/ai-scoring.md` for full deliverable plan._

- Baseline results saved to `eval/baselines/<model>.json`
- Regression = any per-field accuracy drops by >10% vs. previous run
- Report: per-field delta table + overall pass/fail

## Dataset Composition

Target: 8–10 synthetic invoices covering:

| Category | Count | Purpose |
|----------|-------|---------|
| Perfect / happy path | 3 | Baseline accuracy |
| Missing data | 3 | Missing ref number or customer name |
| Invalid data | 2 | Provider IDs not in mock registry |
| Blurry / low quality | 2 | Degraded scan quality |

⏳ **Dataset will be created in MUL-12.** Actual files will go in `public/synthetic-invoices/` with ground truth in `eval/dataset.ts` or `ground_truth.json`.
