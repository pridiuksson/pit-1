# Matmissionen n8n Document Trust Pipeline

Form upload → config-driven vision extraction → deterministic validation → duplicate detection → n8n Data Tables → live HTML / JSON / CSV dashboard.

## Live Workflows & Tables

| Item | ID / URL | Notes |
|---|---|---|
| Intake workflow | `3sstoZjxxcwwhTYR` (`Matmissionen document intake`) | 24 nodes, published |
| Dashboard workflow | `84ZvBDO8AZDMGQCz` (`Matmissionen stats dashboard`) | 8 nodes, published |
| Form URL | `https://matmissionen.app.n8n.cloud/form/matmissionen-intake` | Upload PNG, JPG, or PDF (`transport_invoice` or `energy_bill`) |
| Dashboard URL | `https://matmissionen.app.n8n.cloud/webhook/matmissionen/stats` | HTML (`?format=json`, `?format=csv`, optional `?batchId=...`) |
| `documents` table | `HJDH1Frpj235Z3IH` | Document headers, status, flags JSON, raw extraction audit |
| `shipments` table | `RCNYmk0aPPU0gNJj` | Canonical transport shipment rows |
| `document_types` table | `2RYCzXgNBlaSoNC8` | Config-driven `transport_invoice` + `energy_bill` prompts & rules |
| Academic Cloud credential | `akKPcz37ngmBYo44` | `httpBearerAuth` created from `ACADEMIA_KEY` via n8n REST API |

## Models

- **Images (PNG/JPG):** DeepSeek V4.1 Flash (`deepseek-v4.1-flash-1017`) on Academic Cloud (`https://chat-ai.academiccloud.de/v1/chat/completions`, `temperature: 0`, `response_format: {"type":"json_object"}`, `chat_template_kwargs: {"enable_thinking": false}`) with 2× upscale + 62% left-column crop.
- **PDFs:** Anthropic `claude-sonnet-5` via n8n Gateway credits (`document: analyze`).
- **Gemini:** experimental baseline only (`gemini-4-hydrogen`).

## Verification & Test Harness

```sh
# 1. Unit tests against deployed live Code nodes (H1-H3, H6 Excel parity, C2, C3, C5-C7, Slice 4 & 5)
node n8n/tests/run-unit.mjs --strict

# 2. Live intake E2E tests via published Form + Data Table checks
node n8n/tests/run-intake.mjs invoice-1
node n8n/tests/run-intake.mjs invoice-2
node n8n/tests/run-intake.mjs invoice-3
node n8n/tests/run-intake.mjs invoice-1-pdf
node n8n/tests/run-intake.mjs duplicate
node n8n/tests/run-intake.mjs energy-bill

# 3. Live dashboard E2E parity (HTML, JSON, CSV, Data Tables, Slice 4 quality/insights, Slice 5 energy split)
node n8n/tests/run-dashboard.mjs
```

## Key Files

```text
n8n/
  README.md
  mcp/client.mjs                              # n8n Cloud MCP CLI
  workflows/
    01-document-intake.ts / .json             # Intake workflow (SDK source + exported live JSON)
    02-stats-dashboard.ts / .json             # Stats dashboard (SDK source + exported live JSON)
  data-tables/
    matmissionen-documents.schema.json
    matmissionen-shipments.schema.json
    matmissionen-document-types.schema.json
    matmissionen-document-types.seed.json     # Config rows: transport_invoice + energy_bill
  prompts/
    transport-invoice.md
    energy-bill.md
  tests/
    fixtures/                                 # excel-rows.json + expected invoice & energy fixtures
    run-unit.mjs
    run-intake.mjs
    run-dashboard.mjs
```
