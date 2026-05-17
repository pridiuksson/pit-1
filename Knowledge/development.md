# Development Guide

> **Status**: Active — populated from project initialization (Steps 1-3).

## Tech Stack

| Layer | Technology | Version | Notes |
|-------|-----------|---------|-------|
| Framework | Next.js (App Router) | ^16.2.3 | Deployed on Vercel. Turbopack in dev. |
| UI | Shadcn UI + Tailwind CSS | shadcn ^4.5.0, tailwindcss ^4 | New-york style. `@theme inline` bridge required. |
| AI / VLM | GLM-OCR via `@ai-sdk/openai-compatible` | ai 7.0.0-beta.66 | `generateObject` for structured extraction |
| AI / VLM (alt) | `@ai-sdk/google` | 4.0.0-beta.27 | Fallback VLM provider. Requires `GOOGLE_GENERATIVE_AI_API_KEY` env var if used. |
| Validation | Zod | ^4.3.6 | v4 — `.nullable()` same as v3, `.nullish()` includes `undefined` |
| Font | Geist | ^1.7.0 | Import `GeistSans` from `geist/font/sans` |
| Charts | Recharts | ^3.8.0 | Confidence/extraction visualization |
| Toasts | Sonner | ^2.0.7 | Notification system |
| Icons | Lucide React | ^0.577.0 | UI icons (shadcn default) |
| Eval | TypeScript scripts via `tsx` | tsx ^4.21.0, dotenv-cli ^11.0.0 | `npx tsx scripts/eval-extraction.ts`. `dotenv-cli` loads `.env.local` for scripts. |
| Package manager | npm | — | `package-lock.json` committed |

## Project Structure

Actual file tree as of initialization:

```
src/
├── app/
│   ├── globals.css          # Tailwind v4 imports + @theme inline bridge + CSS custom properties
│   ├── layout.tsx           # Root layout with GeistSans font variable
│   └── page.tsx             # Placeholder homepage
├── lib/
│   ├── schemas.ts           # Zod schemas (ExtractedFieldsSchema, ExtractionResultSchema)
│   └── utils.ts             # cn() utility (clsx + tailwind-merge)
└── components/              # Shadcn components (empty — add via `npx shadcn add`)
scripts/
└── test-glm-ocr.ts          # GLM-OCR API test script (multi-payload probing)
public/                      # Static assets (empty — synthetic invoices will go here)
components.json              # Shadcn config (new-york style, @/* aliases)
next.config.ts               # Next.js config (minimal — Turbopack via --turbopack flag)
tsconfig.json                # TypeScript config (bundler resolution, @/* paths)
postcss.config.mjs           # PostCSS with @tailwindcss/postcss
package.json                 # Deps: ai, zod, react, next, tailwind, shadcn ecosystem
```

Planned but not yet created:
```
src/
├── app/api/extract/route.ts       # Extraction API endpoint (Step 4)
├── lib/extraction.ts              # VLM call + field parsing (Step 4)
├── lib/confidence.ts              # Composite confidence scorer (Step 5)
└── lib/validation.ts              # Business rule checks (Step 5)
eval/
├── dataset.ts                     # Golden dataset (Step 6)
├── types.ts                       # Eval types
├── metrics.ts                     # Scoring functions
└── harness.ts                     # runEval() pipeline
scripts/
├── eval-extraction.ts             # CLI entry for eval
└── check-regression.ts            # Baseline comparison
public/synthetic-invoices/         # Synthetic invoice images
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
Image upload → API route → VLM call (GLM-OCR) → Zod parse → Confidence score → UI display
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

- **Tailwind v4 + shadcn**: Must use `@theme inline` bridge in `globals.css` to expose CSS custom properties as utility classes (e.g., `--color-background: var(--background)`). Without it, all shadcn components render unstyled — silently, no error.
- **Geist font**: Import `GeistSans` from `geist/font/sans` (NOT from `geist/font` — that path is deprecated). Apply via `GeistSans.variable` on `<html>` to expose `--font-geist-sans` CSS var. Using `className` inlines the font but doesn't set the CSS var.
- **Zod v4**: `.nullable()` works same as v3. `.nullish()` includes `undefined`. Error format changed — `ZodError.issues[].message` formatting differs from v3.
- **GLM-OCR**: Response shape not yet verified. Test script at `scripts/test-glm-ocr.ts` tries multiple payload shapes (raw base64, data URI, `file` vs `image` field names) and response paths (`data.result.text`, `data.blocks[].text`, etc.). The `layout_parsing` endpoint likely returns structured blocks, not flat text.
- **AI SDK v7 beta**: `ai@7.0.0-beta.66` has API surface differences from v4. `streamObject` generics changed, `onFinish` callback shape differs, `tool()` requires Zod schema for parameters.

## Module Map

| Export | File | Type |
|--------|------|------|
| `ExtractedFieldsSchema` | `src/lib/schemas.ts` | Zod schema (5 fields: customerName, referenceNumber, providerId, dateOfService, totalAmount) |
| `ExtractionResultSchema` | `src/lib/schemas.ts` | Zod schema (fields, rawText, scanQuality, flags) |
| `ExtractedFields` | `src/lib/schemas.ts` | Type (inferred) |
| `ExtractionResult` | `src/lib/schemas.ts` | Type (inferred) |
| `cn()` | `src/lib/utils.ts` | Utility function |
| `RootLayout` (default) | `src/app/layout.tsx` | React component |
| `Home` (default) | `src/app/page.tsx` | React component |
