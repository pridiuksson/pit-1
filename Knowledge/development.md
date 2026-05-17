# Development Guide

> **Status**: Scaffold — will be populated during implementation.

## Tech Stack

| Layer | Technology | Notes |
|-------|-----------|-------|
| Framework | Next.js (App Router) | Deployed on Vercel |
| UI | Shadcn UI + Tailwind CSS | Side-by-side document + data view |
| AI / VLM | GLM-OCR or GPT-4o | Structured extraction via `generateObject` |
| Validation | Zod | Schema for extracted fields + confidence |
| Eval | TypeScript scripts | `npx tsx scripts/eval-extraction.ts` |
| Package manager | npm | — |

## Project Structure

_Populate as the project takes shape. Example:_

```
src/
├── app/
│   ├── page.tsx              # Main cockpit UI
│   ├── layout.tsx
│   └── api/
│       └── extract/
│           └── route.ts      # Extraction API endpoint
├── lib/
│   ├── extraction.ts         # VLM call + field parsing
│   ├── confidence.ts         # Composite confidence scorer
│   ├── schema.ts             # Zod schemas
│   └── validation.ts         # Business rule checks (provider registry, ref format)
├── components/
│   └── ...                   # Shadcn components
eval/
├── dataset.ts                # Golden dataset (labeled examples)
├── types.ts                  # Eval types
├── metrics.ts                # Scoring functions
└── harness.ts                # runEval() pipeline
scripts/
├── eval-extraction.ts        # CLI entry for eval
└── check-regression.ts       # Baseline comparison
public/
└── synthetic-invoices/       # Synthetic invoice images
ground_truth.json             # Expected outputs per image
```

## Key Constraints

- **No database** — synthetic data only, no persistence
- **No PDF parsing** — use pre-rendered synthetic invoice images
- **5-hour budget** — every feature must justify its time cost
- **Demo-first** — must be presentable in a 45-min interview session
- **PII awareness** — uploaded files not persisted; API calls are the only data boundary

## Patterns

### Extraction Pattern

```
Image upload → API route → VLM call → Zod parse → Confidence score → UI display
```

### Confidence Scoring Pattern

Four-signal weighted composite (see `Knowledge/ai-scoring.md`):
- Extraction confidence (0.35) — LLM self-reported per field
- Completeness (0.25) — binary field presence
- Validation (0.25) — business rule checks
- Scan quality (0.15) — pre-extraction quality flags

### Eval Pattern

```
Golden dataset → run extraction → compare against ground truth → per-field accuracy report
```

## Gotchas

_Populate during implementation as issues are discovered._

## Module Map

_Populate as files are created. Maps exports to their files for quick navigation._
