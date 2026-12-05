# Matmissionen n8n document trust pipeline

Form upload → vision extraction → deterministic validation → n8n Data Tables.

## Live workflow

| Item | Value |
|---|---|
| Intake workflow | `8SCOM4HC8ACS3PP8` (`Matmissionen document intake (DeepSeek)`) |
| Source of truth | `n8n/workflows/01-document-intake.ts` |
| JSON snapshot | `n8n/workflows/01-document-intake.json` |
| Form | `https://matmissionen.app.n8n.cloud/form/matmissionen-intake` |
| Tables | `documents` `HJDH1Frpj235Z3IH`, `shipments` `RCNYmk0aPPU0gNJj`, `document_types` `2RYCzXgNBlaSoNC8` |

## Models

**Images: DeepSeek V4.1 Flash** (`deepseek-v4.1-flash-1017`) on Academic Cloud.
`POST https://chat-ai.academiccloud.de/v1/chat/completions`.

- `response_format: {"type":"json_object"}`
- `chat_template_kwargs: {"enable_thinking": false}` — without this the reasoning trace can consume the whole token budget.
- Two images per request: the full page upscaled 2×, plus a 62% left-column crop. The crop is required for dense two-line `PALL`/`HÖGPALL` and `Brutto`/`Fraktgr.` rows.

**PDFs:** Anthropic `claude-sonnet-5` via n8n Gateway credits (`document: analyze`), until a PDF→image branch is added.

**Gemini fallback:** if ever needed, use `gemini-4-hydrogen`. `gemini-2.5-*` and `gemini-3.5-flash` are legacy and must not be used for new work.

## One-time n8n setup

The MCP import intentionally does not auto-assign credentials to HTTP Request nodes.

1. In n8n: **Credentials → Add → Templated Custom Auth**, name it `Academic Cloud`.
2. Add header `Authorization` = `Bearer {{academia_key}}`.
3. Paste the value of `ACADEMIA_KEY` from `.env.local` when prompted.
4. Open the `Analyze with DeepSeek` node and select the `Academic Cloud` credential.
5. Publish `8SCOM4HC8ACS3PP8`.

## Local extraction harness

```sh
python3 n8n/experiments/academia-extract-test.py
```

Reads `ACADEMIA_KEY` from `.env.local`, preprocesses each sample with `sips` (2× + left crop), and writes `n8n/experiments/results/invoice-{1,2,3}.academia.json`.

## Validation harness

`n8n/experiments/test-validate.mjs` executes the live `Validate and build rows` Code node against the saved extraction results. It checks the evidence-based `fromCity` correction without calling n8n.

## Key files

```
n8n/
  workflows/01-document-intake.ts     # Workflow SDK source
  workflows/01-document-intake.json   # exported live workflow
  data-tables/*.schema.json           # Data Table definitions
  data-tables/matmissionen-document-types.seed.json
  experiments/academia-extract-test.py
  experiments/probe-image-preprocess.ts
  experiments/test-validate.mjs
  experiments/results/invoice-*.academia.json
```
