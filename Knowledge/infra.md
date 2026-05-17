# Infrastructure

> **Status**: Scaffold — will be populated during implementation.

## Deployment

| Platform | Target | Notes |
|----------|--------|-------|
| Vercel | Production + Preview | Next.js app, auto-deploy from `main` |

## Environment Variables

_Populate as API keys and configs are added._

| Variable | Purpose | Required by | Notes |
|----------|---------|-------------|-------|
| `OPENAI_API_KEY` | GPT-4o extraction | `src/lib/extraction.ts` | If using OpenAI |
| `GLM_API_KEY` | GLM-OCR extraction | `src/lib/extraction.ts` | If using ZhipuAI |
| `NODE_ENV` | Environment | All | `development` / `production` |

## External Services

| Service | Purpose | Auth | Rate Limits |
|---------|---------|------|-------------|
| OpenAI API (GPT-4o) | VLM extraction | API key | Standard tier |
| ZhipuAI API (GLM-OCR) | VLM extraction | API key | TBD |

## Data Handling

- **Uploaded files**: Not persisted. In-memory only during extraction, then discarded.
- **API calls**: Only outbound to VLM provider. No data stored by the provider (zero-data-retention where available).
- **Eval dataset**: Synthetic invoices only. No PII.
- **Vercel logs**: May contain request metadata. No file contents logged.

## Local Development

```bash
npm install
npm run dev          # http://localhost:3000
```

## Build & Deploy

```bash
npx tsc --noEmit     # Type check
npm run lint         # Lint
npm run build        # Production build
```

All three must pass before any commit (enforced by `@commit` skill).
