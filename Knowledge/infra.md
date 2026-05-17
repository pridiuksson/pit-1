# Infrastructure

> **Status**: Active — env vars and GLM-OCR endpoint populated. Response shape pending verification.

## Deployment

| Platform | Config | Notes |
|----------|--------|-------|
| Vercel | `next.config.ts` (minimal) | App Router, Turbopack in dev |
| Build | `npm run build` | Must pass before deploy |

## Environment Variables

| Variable | Purpose | Required | Used By |
|----------|---------|----------|---------|
| `GLM_API_KEY` | Bearer token for GLM-OCR API | Yes (extraction) | `scripts/test-glm-ocr.ts`, future `src/lib/extraction.ts` |
| `GOOGLE_GENERATIVE_AI_API_KEY` | API key for Google AI (fallback VLM) | No (fallback) | Only needed if using `@ai-sdk/google` instead of GLM-OCR |

Stored in `.env.local` (gitignored). No other env vars needed for current scope.

## External Services

### GLM-OCR (Primary VLM)

| Property | Value |
|----------|-------|
| **Endpoint** | `https://api.z.ai/api/paas/v4/layout_parsing` |
| **Auth** | Bearer token via `GLM_API_KEY` |
| **Method** | POST |
| **Content-Type** | `application/json` |
| **Payload** | `{ model: "glm-ocr", file: "<base64>" }` (first variant — test script tries 3) |
| **Response shape** | ⚠️ Not yet verified — test script explores multiple shapes |
| **Rate limits** | Unknown — not yet tested |

**Response shape investigation**: The `layout_parsing` endpoint name suggests structured output with blocks/bounding boxes, not plain text. Possible response shapes the test script checks:
- `data.result.text` (flat text)
- `data.result.blocks[].text` (structured blocks)
- `data.blocks[].text` (top-level blocks)
- `data.data.text` (nested data wrapper)
- `data.content` (content field)

After first successful API call, update this doc with the confirmed shape.

## Data Handling

- **Uploaded files**: Not persisted. In-memory only during extraction, then discarded. No `public/` writes.
- **API calls**: Only outbound to GLM-OCR provider. No data stored by the provider (zero-data-retention where available).
- **Eval dataset**: Synthetic invoices only. No PII. Created programmatically.
- **Vercel logs**: May contain request metadata. No file contents logged.

## Build & Deploy

```bash
npx tsc --noEmit     # Type check
npm run lint         # Lint
npm run build        # Production build
```

All three must pass before any commit (enforced by `@commit` skill).

### Development

```bash
npm run dev          # Next.js dev server with Turbopack (http://localhost:3000)
npm run typecheck    # Alias for tsc --noEmit
npx tsx scripts/test-glm-ocr.ts <image>  # Test GLM-OCR API
```
