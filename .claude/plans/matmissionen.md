# Matmissionen — n8n Document Trust Pipeline

> **Status: Delivered & Verified Live (Slices 0–5 complete).**  
> Source-of-truth architecture, ground truth, verification, and demo guide for the Matmissionen document trust workflow on n8n Cloud (`https://matmissionen.app.n8n.cloud`).

---

## Contents

| Section | Use it when |
|---|---|
| [0. Executive summary & live system](#0-executive-summary--live-system) | You need the scope, live URLs/IDs, and acceptance numbers. |
| [1. Architecture & core principles](#1-architecture--core-principles) | You need to know how extraction, validation, and aggregation stay trustworthy. |
| [2. Delivered slices (0–5)](#2-delivered-slices-05) | You need a slice-by-slice summary of what was built and verified. |
| [3. Test suite & verification](#3-test-suite--verification) | You need to run unit, intake E2E, or dashboard E2E checks. |
| [4. Reference: ground truth](#4-reference-ground-truth) | You need the exact printed numbers and trust issues on the sample docs and Excel. |
| [5. Reference: Excel mapping & KPI math](#5-reference-excel-mapping--kpi-math) | You are changing field semantics, VAT handling, or KPI formulas. |
| [6. Reference: data model](#6-reference-data-model) | You are inspecting or changing n8n Data Table schemas. |
| [7. Reference: validation rules](#7-reference-validation-rules) | You are adding, tuning, or debugging plain-language flags. |
| [8. Reference: n8n ops & SDK constraints](#8-reference-n8n-ops--sdk-constraints) | You are updating workflows, credentials, or calling MCP/REST APIs. |
| [9. Repo structure](#9-repo-structure) | You are locating workflows, prompts, tests, or schemas. |
| [10. Demo script (happy path)](#10-demo-script-happy-path) | You are rehearsing or running the live presentation. |
| [11. Decision log & operational guardrails](#11-decision-log--operational-guardrails) | You need the "why" behind a rule or edge case. |

---

## 0. Executive summary & live system

### What it does

> A published n8n Cloud intake workflow reads messy carrier invoices (images or PDFs) and energy bills in one config-driven vision pipeline, normalizes and checks every field deterministically in JavaScript, blocks duplicate re-uploads safely, stores traceable audit rows in n8n Data Tables, and powers a live HTML/JSON/CSV dashboard with Excel-compatible exports, supplier quality metrics, and plain-language insights.

### In scope (delivered)

- Multi-layout vision extraction (`transport_invoice` PNG/JPG via DeepSeek V4.1 Flash; PDF via Anthropic `claude-sonnet-5`), one vision pass per document.
- Deterministic JavaScript validation producing plain-language flags naming document, shipment, and field — never guessing missing values.
- n8n Data Tables (`documents`, `shipments`, `document_types`) with all canonical Excel columns plus audit metadata.
- Idempotent duplicate protection by SHA-256 `sourceHash` and normalized `invoiceKey`.
- Live webhook serving HTML dashboard, `?format=json`, and 16-column RFC-4180 `?format=csv` (with CSV formula-injection protection).
- Per-supplier / per-carrier quality tables and deterministic insights (coverage, completeness, VAT ambiguity, date outlier, weekly cost-over-time trend).
- Config-driven extensibility proven live with a second document type (`energy_bill`) stored alongside transport invoices without inflating freight `/pallet` or `/kg` KPIs.
- Unit, intake E2E, and dashboard E2E test suite (`n8n/tests/`).

### Intentionally skipped

- OCR/template per-carrier parsers (single schema-guided vision prompt handles arbitrary layouts).
- ML confidence scoring / LLM-as-judge (deterministic Code nodes decide every trust rule).
- ERP/NetSuite posting, auth/roles, multi-file batch/email intake, and chart libraries.
- Custom correction form UI (Matmissionen edits flagged rows directly in n8n Data Tables and refreshes the dashboard).

### Live endpoints & IDs (`projectId: T620xqWFNre1UVwf`)

| Resource | ID / URL | Status |
|---|---|---|
| **Single Entry Point (Dashboard + Upload Modal)** | `https://matmissionen.app.n8n.cloud/webhook/matmissionen/stats` | **Published** (`02-stats-dashboard`, ID `84ZvBDO8AZDMGQCz`, 8 nodes) |
| **Underlying Intake Endpoint** | `https://matmissionen.app.n8n.cloud/form/matmissionen-intake` | **Published** (`01-document-intake`, ID `3sstoZjxxcwwhTYR`, 24 nodes; invoked by dashboard modal) |
| **Dashboard JSON API** | `https://matmissionen.app.n8n.cloud/webhook/matmissionen/stats?format=json` | **Live** (machine-readable aggregate metrics, quality & flags) |
| **Dashboard CSV Export** | `https://matmissionen.app.n8n.cloud/webhook/matmissionen/stats?format=csv` | **Live** (16-column Excel spreadsheet export) |
| **OpenAPI 3.1 Spec** | `https://matmissionen.app.n8n.cloud/webhook/matmissionen/stats?format=openapi` | **Live** (self-describing API spec + AI assistant & frontend integration guide) |
| **Document Viewer & Preview** | `https://matmissionen.app.n8n.cloud/webhook/matmissionen/stats?doc=<documentId>` | **Live** (full-page document image/PDF viewer + download) |
| **`matmissionen_documents`** | `HJDH1Frpj235Z3IH` | **Live** (acceptance state: 3 transport + 1 duplicate + 1 energy) |
| **`matmissionen_shipments`** | `RCNYmk0aPPU0gNJj` | **Live** (acceptance state: 10 canonical transport shipments) |
| **`matmissionen_document_types`** | `2RYCzXgNBlaSoNC8` | **Live** (`transport_invoice` + `energy_bill`) |
| **`Academic Cloud` credential** | `akKPcz37ngmBYo44` (`httpBearerAuth`) | **Active** (DeepSeek V4.1 Flash image calls) |
| **`Gateway credits` credential** | Managed (`anthropicApi`) | **Active** (Anthropic `claude-sonnet-5` PDF calls) |

### Acceptance headline (3 canonical transport invoices)

| Metric | Expected / Live Value | Notes |
|---|---|---|
| Transport documents / shipments | **3 / 10** | Duplicate (`1`) and energy (`1`) rows tracked separately |
| Pallets / hauling weight | **25 / 14,660 kg** | Gross weight (`5,615 kg`) stored separately |
| Price ex VAT / inc VAT | **25,493.60 / 31,867.01 SEK** | Theoretical `25,493.60 × 1.25 = 31,867.00`; per-row 2-decimal rounded sum = `31,867.01` |
| Cost per pallet ex VAT | **1,108.42 SEK** | Computed over **9 / 10** costed rows (**23** pallets; Shipment 4 on Inv 2 has no printed total) |
| Cost per kg ex VAT | **1.6878 SEK** | Computed over **7 / 10** complete rows (**13,920** hauling kg) |
| Duplicate re-upload | **1 `duplicate` document, 0 new shipments** | Totals remain untouched |
| Energy bill separation (Slice 5) | **1 doc, 3,500 kWh, 4,200.00 ex / 5,250.00 inc** | Shown in `energy` section; zero impact on freight `/pallet` or `/kg` |

---

## 1. Architecture & core principles

1. **The LLM reads; deterministic code judges.** Extraction prompts return printed text/numbers plus evidence strings and confidence only. `Validate and build rows` enforces every business, math, date, currency, and trust rule deterministically.
2. **Null plus flag, never a guess.** Missing totals, weights, origin cities, or unprinted issuers stay `null` with an explicit flag (`SHIPMENT_TOTAL_MISSING`, `WEIGHT_MISSING`, `CITY_MISSING`, `ISSUER_NOT_FOUND`). Zero and blank never masquerade as real measurements.
3. **Configuration lives in `document_types`.** Prompts, JSON schemas, required fields, and validation thresholds load dynamically from `matmissionen_document_types`. Adding a new document type requires a config row + normalizer branch, not rebuilding the workflow.
4. **Media-aware vision routing:**
   - **PNG/JPG (`image/*`)** -> `Preprocess image` (2× upscale + 62% left-column crop PNG via pure Node/zlib) -> `Analyze with DeepSeek` (`deepseek-v4.1-flash-1017` on Academic Cloud `https://chat-ai.academiccloud.de/v1/chat/completions`, `temperature: 0`, `response_format: {"type":"json_object"}`, `chat_template_kwargs: {"enable_thinking": false}`). This avoids the Anthropic cloud OOM encountered on multi-image 2× PNG payloads while keeping left-column origin/weight lines crisp.
   - **PDF (`application/pdf`)** -> `Analyze PDF` (`@n8n/n8n-nodes-langchain.anthropic`, `claude-sonnet-5`, `document: analyze` via Gateway credits).
   - **Unsupported MIME types** -> clean `UNSUPPORTED_MEDIA` rejection without calling a vision model.
5. **Traceability & idempotency:** Every file gets a SHA-256 `sourceHash` and normalized `invoiceKey`. Non-failed existing rows trigger the duplicate audit branch before writing shipments.

---

## 2. Delivered slices (0–5)

| Slice | Outcome | Verified proof | Status |
|---|---|---|---|
| **0 — One invoice E2E** | `Invoice example 1.png` -> 1 `documents` row (`F301591119`), 2 `shipments` rows, explicit `defineBelow` Data Table mappings, `CITY_MISSING`, `WEIGHT_MISSING`, `UNIT_MISMATCH`, no `COMPANY_MISSING`. | `H1`, `C2`, `C3`, `C4` (`exec=53`) | **done** |
| **1 — Three layouts & PDF** | Invoices 1–3 normalize into 10 shipments / 25 pallets / 14,660 kg; PDF path via `Analyze PDF` matches PNG; evidence guard corrects contradicting `fromCity` (`FROM_CITY_CORRECTED_FROM_EVIDENCE`). | `H2` (`exec=54`), `H3` (`exec=55`), `C1` (`exec=51`), `C7` | **done** |
| **2 — Duplicate protection** | Re-uploading Invoice 3 creates 1 `status = duplicate` audit row (`DUPLICATE_DOCUMENT`) and `0` new shipment rows; KPI totals stay invariant. | `H4` (`exec=56`) | **done** |
| **3 — Dashboard, JSON & CSV** | `02-stats-dashboard` serves responsive HTML, `?format=json`, and 16-column `?format=csv`; passes 36-row September Excel parity test (`147` pallets, `92,090` kg, `619.01`/pal, `0.9881`/kg). | `H5`, `H6`, `C5`, `C6` (`run-dashboard.mjs`) | **done** |
| **4 — Supplier quality & insights** | `byCompany`, `byBookedAt`, and `byHaulageContractor` quality breakdowns + 5 deterministic insights (coverage, completeness, VAT ambiguity, date cluster outlier, outlier-filtered weekly cost-over-time trend). | Unit + live dashboard checks | **done** |
| **5 — Energy bill extensibility** | `energy_bill` seeded in `document_types`; synthetic bill `EB-2026-0910` (3,500 kWh, 4,200 ex / 5,250 inc SEK) processed through unchanged intake and separated in dashboard `energy` section. | Unit + E2E (`exec=57`) + dashboard checks | **done** |

---

## 3. Test suite & verification

### Commands

| Layer | Command | What it verifies |
|---|---|---|
| **Offline unit + live-code spec suite** | `node n8n/tests/run-unit.mjs --strict` | Extracts `Validate and build rows` and aggregator JS straight from published n8n workflows via MCP and runs all fixture/rule/Excel parity specs (**17/17 passing**). |
| **Intake E2E suite** | `node n8n/tests/run-intake.mjs <invoice-1\|invoice-2\|invoice-3\|invoice-1-pdf\|duplicate\|unknown-type\|energy-bill\|all>` | Submits real files to `https://matmissionen.app.n8n.cloud/form/matmissionen-intake`, polls executions, inspects `Validate and build rows`, and asserts Data Table state. |
| **Dashboard E2E suite** | `node n8n/tests/run-dashboard.mjs` | Verifies HTML, JSON, 16-column RFC-4180 CSV, Data Table parity, Slice 4 quality/insights, and Slice 5 `energy` separation against the live webhook. |
| **Typecheck & lint** | `npx tsc --noEmit && npm run lint` | Confirms repo TypeScript/lint cleanliness (`exit 0`). |

### Hygiene notes

- `n8n/tests/run-intake.mjs` polls MCP with backoff to respect n8n Cloud rate limits and `get_data_table_rows` `limit <= 100`.
- Clear `matmissionen_documents` and `matmissionen_shipments` before starting a fresh full acceptance run (never delete `matmissionen_document_types`).
- Never print or commit `.env.local` tokens (`N8N_TOKEN`, `N8N_API_KEY`, `ACADEMIA_KEY`, `GOOGLE_GENERATIVE_AI_API_KEY`, `CRAFTMYPDF`).

---

## 4. Reference: ground truth

### 4.1 Excel benchmark (`Excel Sheet Hack4Good Matmissionen.xlsx`)

36 rows from September 2026 used to prove aggregator math (`H6` parity test, separate from the 3-invoice acceptance set):

- Columns: `Date of shipment | Company | From | To | Booked at | Haulage contractor | No. of pallets | Hauling weight | Price excluding VAT | Price including VAT | Price per pallet ex VAT | Price per Hauling KG ex VAT`
- Totals: **147 pallets, 92,090 kg, 90,994.46 SEK ex VAT, 113,743.07 SEK inc VAT, 619.01 SEK/pallet, 0.9881 SEK/kg.**
- `Price including VAT = 1.25 × Price excluding VAT` on every row. `Company` contains `Supplier A`, `Supplier B`, or blank.

### 4.2 Invoice 1 — `F301591119` (`Invoice example 1.png`)

Header: customer code `15042`, invoice date `2026-10-28` (`261028`), customer `Stockholms Stadsmission`, reference `Markus Marklund`, orders `2065247` & `2065254`.

| # | Order | Date | Company | From | To | Line | Pallets | Hauling kg | Ex VAT | Inc VAT | Key flags |
|---|---|---|---|---|---|---|---|---|---|---|---|
| 1 | 2065247 | 2026-10-27 | Supplier A | `null` | Örebro | `Frakt 1 Pall Örebro` (+2 `Engångspall` excluded) | 1 | `null` | 1200.00 | 1500.00 | `CITY_MISSING`, `WEIGHT_MISSING`, `VAT_RATE_ASSUMED` |
| 2 | 2065254 | 2026-10-27 | Supplier A | `null` | Västerås | `Frakt 1 Pall Västerås/Eskilstuna` (`unit = Kg`!) | 1 | `null` | 800.00 | 1000.00 | `CITY_MISSING`, `WEIGHT_MISSING`, `UNIT_MISMATCH`, `VAT_RATE_ASSUMED` |

Document-level flags: `ISSUER_NOT_FOUND`, `INVOICE_TOTAL_MISSING`; per-shipment: `HAULIER_MISSING`, `BOOKED_AT_MISSING`. Status: `needs_review`.

### 4.3 Invoice 2 — `100248696` (`Invoice example 2.png`, page 2/3)

| # | Fraktdelsnr | Date | Company | From | To | Service / Temp | Pallets | Gross kg | Hauling kg | Ex VAT | Inc VAT |
|---|---|---|---|---|---|---|---|---|---|---|---|
| 1 | 6316665865 | **2026-03-06** | `null` (Matcentralen) | Malmö | Kalmar | STYCKEGODS / Torrt | 2 (`2.0 PALL`) | 650 | 740 | 1912.32 | 2390.40 |
| 2 | 6359194203 | 2026-10-12 | `null` (Matcentralen) | Malmö | Trollhättan | STYCKEGODS / Kylt | 2 (`1 PALL + 1 HÖGPALL`) | 750 | 1110 | 3662.83 | 4578.54 |
| 3 | 6360483520 | 2026-10-19 | Supplier C | Västervik | Trollhättan | STYCKEGODS / Fryst | 3 (`3.0 PALL`) | 450 | 1110 | 3182.14 | 3977.68 |
| 4 | 6360529272 | 2026-10-19 | Supplier C | Västervik | Linköping | STYCKEGODS / Fryst | 2 (`2.0 PALL`) | 300 | 740 | **`null`** (cut off) | **`null`** |

Key flags: `SHIPMENT_TOTAL_MISSING` (Row 4), `DATE_CLUSTER_OUTLIER` (Row 1, 7 months earlier), `CUSTOMER_MISMATCH` (Rows 1–2 Matcentralen), `INVOICE_DATE_MISSING`, `INVOICE_TOTAL_MISSING`, `ISSUER_NOT_FOUND`, `BOOKED_AT_MISSING` ×4, `HAULIER_MISSING` ×4, `VAT_RATE_ASSUMED` ×4. Status: `needs_review`.

### 4.4 Invoice 3 — `230406` (`Invoice example 3.png`, green truck carrier logo)

| # | Sändningsnr | Date | Company | From | To | Pallets | Gross kg | Hauling kg | Hauler | Ex VAT | Inc VAT |
|---|---|---|---|---|---|---|---|---|---|---|---|
| 1 | 6763503817 | 2026-10-21 | Supplier A | Västerås *(ref; optional)* | Trollhättan | 2 | 425 | 1600 | Hauler A | 1911.15 | 2388.94 |
| 2 | 0010042091 | 2026-10-22 | `null` (Matmissionen) | Västerås | Västerås | 2 | 820 | 1560 | Hauler B | 1184.39 | 1480.49 |
| 3 | 0010043768 | 2026-10-22 | `null` (Matmissionen) | Linköping | Linköping | 4 | 1400 | 3120 | Hauler C | 2937.77 | 3672.21 |
| 4 | 0010040608 | 2026-10-22 | `null` (Matmissionen) | Örebro | Örebro | 6 | 820 | 4680 | Hauler C | 8703.00 | 10878.75 |

Key flags: `VAT_MISMATCH` ×4 (`VAT 25%` printed while `TOTAL == Pris`), `INVOICE_DATE_MISSING`, `INVOICE_TOTAL_MISSING`, `ISSUER_NOT_FOUND`, `BOOKED_AT_MISSING` ×4 (plus `CITY_MISSING` on Row 1 when cropped ref is omitted, which is allowed per `fromCityOptional: true` rather than guessing). Status: `needs_review`.

### 4.5 Synthetic Energy Bill — `EB-2026-0910` (Slice 5)

- `issuer`: `Vattenfall Kundservice AB`, `invoiceDate`: `2026-10-05`, `periodStart`: `2026-09-01`, `periodEnd`: `2026-09-30`, `meterPoint`: `735999100001234567`, `kwh`: `3500`, `printedTotalExVat`: `4200.00`, `printedTotalIncVat`: `5250.00`, `vatRate`: `0.25`, `shipmentCount`: `0`, `status`: `accepted`.

---

## 5. Reference: Excel mapping & KPI math

### Canonical shipment mapping

| Excel column | Canonical field | Rule |
|---|---|---|
| Date of shipment | `shipmentDate` | ISO date normalized from `Lev.dat`, `Lastn.datum`, `Transportdatum`, `261028`. Stored in Data Tables as `YYYY-MM-DDT12:00:00.000Z`. |
| Company | `company` | External goods supplier/sender (`Från`, `Avsändare`, or supplier ref). Always `null` for Matmissionen / Stadsmission / Matcentralen; never the customer or delivery site. Blanks are valid (`COMPANY_MISSING` permanently removed). |
| From | `fromCity` | Origin / `Lossningsort` / reference city; validated against `fromTo` quote (`FROM_CITY_CORRECTED_FROM_EVIDENCE` if mismatched) and never guessed from `"Frakt N Pall <ToCity>"`. |
| To | `toCity` | Receiver / `Leveransort`. |
| Booked at | `bookedAt` | Carrier/issuer **if printed**. Otherwise `null` + `BOOKED_AT_MISSING` / `ISSUER_NOT_FOUND`. |
| Haulage contractor | `haulageContractor` | Explicit hauler (`Transporttjänst` e.g. `Hauler A/B/C`). Otherwise `null` + `HAULIER_MISSING`. |
| No. of pallets | `pallets` | Sum of `PALL` + `HÖGPALL`; `Engångspall` excluded. |
| Hauling weight | `haulingWeightKg` | Chargeable weight (`Fraktgr. kg`, `Fraktdragande vikt`). Gross weight is saved separately in `grossWeightKg`. |
| Price excluding VAT | `priceExVat` | Printed `Pris`/`Belopp` base amount, even when `TOTAL == Pris`. |
| Price including VAT | `priceIncVat` | `priceExVat × (1 + vatRate)`; uses `0.25` default if omitted (`VAT_RATE_ASSUMED`), or keeps rate & adds `VAT_MISMATCH` if `TOTAL == Pris`. |
| Price per pallet ex VAT | `pricePerPalletExVat` | `priceExVat / pallets` when both are positive; otherwise `null`. |
| Price per Hauling KG ex VAT | `pricePerKgExVat` | `priceExVat / haulingWeightKg` when both are positive; otherwise `null`. |

### KPI & export rules

- **Volume KPIs** sum all non-duplicate, non-failed transport shipments (`documentType === 'transport_invoice'`).
- **Ratio KPIs** include only complete pairs: `costPerPalletExVat` divides total price of costed pallet rows by total pallets on those same rows (`9/10` rows, `23` pallets); `costPerKgExVat` divides total price of costed weight rows by hauling weight on those same rows (`7/10` rows, `13,920` kg). Coverage counts appear alongside every KPI.
- **Time-series insight** groups valid transport shipments by ISO week (`Europe/Stockholm`) while excluding `DATE_CLUSTER_OUTLIER` shipments (e.g. `2026-03-06` on Invoice 2) so a 7-month typo/outlier never distorts the recent trend.
- **CSV header (16 columns):**  
  `Date of shipment, Company, From, To, Booked at, Haulage contractor, No. of pallets, Hauling weight, Price excluding VAT, Price including VAT, Price per pallet ex VAT, Price per Hauling KG ex VAT, Document ID, Invoice number, Status, Flags`  
  Cells starting with `=`, `+`, `-`, or `@` are prefixed with `'` to prevent spreadsheet formula injection.

---

## 6. Reference: data model

### 6.1 `matmissionen_documents` (`HJDH1Frpj235Z3IH`)

Columns (`defineBelow`): `documentId`, `documentType`, `sourceFile`, `sourceHash`, `invoiceKey`, `batchId`, `issuer`, `invoiceNumber`, `invoiceDate` (`date`), `currency`, `printedTotalExVat`, `printedTotalIncVat`, `shipmentCount`, `totalPallets`, `totalHaulingWeightKg`, `confidence`, `status` (`accepted` / `needs_review` / `duplicate` / `failed`), `flags_object` (JSON string), `rawExtraction_object` (JSON string).

### 6.2 `matmissionen_shipments` (`RCNYmk0aPPU0gNJj`)

Columns (`defineBelow`): `documentId`, `shipmentKey`, `shipmentId`, `shipmentDate` (`date`), `company`, `fromCity`, `toCity`, `bookedAt`, `haulageContractor`, `pallets`, `grossWeightKg`, `haulingWeightKg`, `priceExVat`, `priceIncVat`, `vatRate`, `pricePerPalletExVat`, `pricePerKgExVat`, `reference`, `service`, `temperature`, `volumeM3`, `co2Kg`, `confidence`, `status`, `flags_object`.

### 6.3 `matmissionen_document_types` (`2RYCzXgNBlaSoNC8`)

Columns: `typeKey`, `displayName`, `matchHints`, `schema_object`, `prompt`, `requiredFields_object`, `validationRules_object`, `enabled`. Seeded via `n8n/data-tables/matmissionen-document-types.seed.json`.

---

## 7. Reference: validation rules

Each flag stores `{ code, severity, field, message, evidence, shipmentId? }` with plain-English text referencing the document/shipment and Swedish source terms where relevant.

| Code | Severity | Triggers `needs_review` | Condition |
|---|---|---|---|
| `EXTRACTION_PARSE_FAILED` | error | yes | Vision output is invalid JSON. |
| `UNKNOWN_DOCUMENT_TYPE` | error | yes | Submitted type missing or disabled in `document_types`. |
| `CURRENCY_MISMATCH` | error | yes | Currency is not `SEK`. |
| `INVOICE_NUMBER_MISSING` | error | yes | No invoice number extracted. |
| `SHIPMENT_TOTAL_MISSING` | error | yes | Shipment price is missing/unprinted (e.g. cut off on Invoice 2 row 4). |
| `LINE_SUM_MISMATCH` | error | yes | Sum of shipment prices disagrees with printed invoice total (> 0.05 tolerance). |
| `ZERO_OR_NEGATIVE` | error | yes | Pallets, weight, price, or energy kWh <= 0 when provided. |
| `VAT_MISMATCH` | warning | yes | Printed total disagrees with `priceExVat × (1 + vatRate)` (e.g. Invoice 3 `TOTAL == Pris`). |
| `UNIT_MISMATCH` | warning | yes | Pallet line billed with unit `Kg` and no weight printed (Invoice 1 row 2). |
| `WEIGHT_MISSING` | warning | yes | Shipment has no chargeable hauling weight (excludes from cost/kg). |
| `DATE_CLUSTER_OUTLIER` | warning | yes | Shipment date differs by > 90 days from the invoice cluster median. |
| `LOW_CONFIDENCE` | warning | yes | Extraction confidence `< 0.70`. |
| `DUPLICATE_DOCUMENT` | error | terminal (`duplicate`) | Non-failed document already matches `sourceHash` or `invoiceKey`. |
| `INVOICE_DATE_MISSING` | warning | no | No invoice-level date printed. |
| `INVOICE_TOTAL_MISSING` | warning | no | No invoice-level total printed. |
| `ISSUER_NOT_FOUND` | warning | no | No carrier/issuer text printed (`Booked at` left null). |
| `BOOKED_AT_MISSING` | warning | no | Shipment `bookedAt` is null. |
| `HAULIER_MISSING` | warning | no | No explicit `haulageContractor` printed. |
| `CITY_MISSING` | warning | no | `fromCity` or `toCity` absent; never guessed. |
| `PALLETS_MISSING` | warning | no | Pallets missing/null on a transport shipment. |
| `PRICE_MISSING` | warning | no | Price missing on an energy bill (`energy_bill`). |
| `KWH_MISSING` | warning | no | Consumption kWh missing on an energy bill (`energy_bill`). |
| `DATE_MISSING` | warning | no | Shipment date missing on transport row. |
| `DATE_OUT_OF_RANGE` | warning | no | Shipment date > 30 days before `invoiceDate` or outside allowed window. |
| `VAT_RATE_ASSUMED` | warning | no | No VAT rate printed; config default (`0.25`) applied. |
| `ODD_VALUE` | warning | no | Cost/pallet, cost/kg, or weight/pallet outside configurable sanity bounds. |
| `CUSTOMER_MISMATCH` | warning | no | Sender/receiver names `Matcentralen` rather than `Matmissionen`/`Stadsmission`. |
| `FROM_CITY_CORRECTED_FROM_EVIDENCE` | warning | no | Model `fromCity` contradicted printed `fromTo` evidence; evidence won. |

---

## 8. Reference: n8n ops & SDK constraints

### Useful MCP & REST commands

```bash
node n8n/mcp/client.mjs tools
node n8n/mcp/client.mjs call search_workflows '{"projectId":"T620xqWFNre1UVwf","query":""}'
node n8n/mcp/client.mjs call get_workflow_details '{"workflowId":"3sstoZjxxcwwhTYR"}'
node n8n/mcp/client.mjs call get_workflow_details '{"workflowId":"84ZvBDO8AZDMGQCz"}'
node n8n/mcp/client.mjs call get_data_table_rows '{"projectId":"T620xqWFNre1UVwf","dataTableId":"HJDH1Frpj235Z3IH","limit":20}'
node n8n/mcp/client.mjs validate n8n/workflows/01-document-intake.ts
node n8n/mcp/client.mjs validate n8n/workflows/02-stats-dashboard.ts
```

### Key platform quirks accounted for in this repo

1. **HTTP credential binding on n8n Cloud:** `create_workflow_from_code` assigns `Gateway credits` to LangChain nodes, not custom HTTP credentials. After regenerating/creating a workflow with `httpRequest`, attach `httpBearerAuth` (`akKPcz37ngmBYo44`) via REST `PUT /api/v1/workflows/{id}` (`N8N_API_KEY`), then run `publish_workflow`.
2. **Timezone safety on Data Table `date` columns:** Bare `YYYY-MM-DD` strings shift back to `YYYY-MM-(DD-1)T23:00:00.000Z` in `Europe/Stockholm`. Workflows store `YYYY-MM-DDT12:00:00.000Z` and format dates in `Europe/Stockholm` (`sv-SE`).
3. **Always `defineBelow` on Data Table inserts:** `autoMapInputData` silently drops unmatched/null fields; explicit schema arrays guarantee every column populates.
4. **SDK Code-node limits:** Embedded JS lives in template literals, avoids unsupported native helpers, and escapes regex backslashes (`\\d`, `\\s`). Webhook responses include `Cache-Control: no-store` and `X-Content-Type-Options: nosniff`.
5. **Large-image OOM avoidance:** DeepSeek handles 2× upscale + 62% left crop cleanly over HTTP; Anthropic `claude-sonnet-5` handles PDFs (`document: analyze`) with required `modelId`.

---

## 9. Repo structure

```text
Matmissionen Sample Documents/
  Excel Sheet Hack4Good Matmissionen.xlsx
  Invoice example 1.png
  Invoice example 2.png
  Invoice example 3.png

n8n/
  README.md
  mcp/
    client.mjs
  workflows/
    01-document-intake.ts
    01-document-intake.json
    02-stats-dashboard.ts
    02-stats-dashboard.json
  data-tables/
    matmissionen-documents.schema.json
    matmissionen-shipments.schema.json
    matmissionen-document-types.schema.json
    matmissionen-document-types.seed.json
  prompts/
    transport-invoice.md
    energy-bill.md
  tests/
    fixtures/
      excel-rows.json
      invoice-1.expected.json
      invoice-2.expected.json
      invoice-3.expected.json
      energy-bill.expected.json
    run-unit.mjs
    run-intake.mjs
    run-dashboard.mjs
  experiments/              # Historical model benchmarks & probes (evidence only)
```

---

## 10. Demo script (happy path, ~5 minutes)

Open one primary tab:
- **App Entry Point:** `https://matmissionen.app.n8n.cloud/webhook/matmissionen/stats`
- *(Optional behind-the-scenes tab for step 7: n8n Data Tables `matmissionen_documents`, `matmissionen_shipments`, `matmissionen_document_types`)*

Two modes: **Zero-risk tour** (use the clean pre-loaded data + optionally submit a duplicate live via the popup modal) or **Full live upload** (clear `documents` and `shipments` first, keep `document_types`, then upload Invoices 1–3 right from the dashboard).

1. **One layout end-to-end (60s):** Click **`+ Upload Document`** on the dashboard, choose `Invoice example 1.png` (`transport_invoice`), and click **Upload & Analyze**. After processing, the dashboard reloads and opens **`Last Upload Log`** automatically (also accessible anytime next to `+ Upload Document`), showing a clickable thumbnail preview of the invoice, direct **`View Full Document ↗`** and **`Open Data Table ↗`** links, the image 2× upscale + 62% left crop path (`deepseek-v4.1-flash-1017`), printed evidence quotes vs canonical fields, `PASS`/`WARN` assertions, and flags (`CITY_MISSING`, `UNIT_MISMATCH`).
2. **Three layouts normalized + real errors caught (60s):** Upload or show Invoices 2 and 3. Highlight Invoice 2 row 4's cut-off total (`SHIPMENT_TOTAL_MISSING` instead of guessing), row 1's 7-month date outlier (`2026-03-06`, `DATE_CLUSTER_OUTLIER`), and Invoice 3's `VAT_MISMATCH` (`TOTAL == Pris` even though `25%` VAT is printed).
3. **Duplicate safety (30s):** Click **`+ Upload Document`** and re-upload `Invoice example 3.png`. The modal reports duplicate detection and reloads: `duplicate` count increments in the sublabel while shipments stay at `10` and totals stay unchanged.
4. **Live dashboard & spreadsheet export (60s):** Walk the KPI cards (**3** docs, **10** shipments, **25** pallets, **14,660 kg**, **25,493.60 SEK ex VAT / 31,867.01 inc VAT**, **1,108.42 SEK/pallet** across 9/10 rows, **1.6878 SEK/kg** across 7/10 rows). Show **Download CSV** (opens a 16-column Excel-ready spreadsheet) and **JSON API** (structured metrics/flags feed for automation).
5. **Supplier quality & insights (45s):** Read **Key Insights** and **Supplier Quality**: *"Supplier A: 2 of 3 shipments have no weight; cost per kg covers 1 of 3"*, *"Invoice 100248696: 1 of 4 shipments has no total"*, *"4 of 10 shipments have ambiguous VAT"*, and the weekly cost-over-time trend.
6. **Extensibility without starting over (30s):** Point to the separate **Energy Bills (Separate Document Type)** panel (`EB-2026-0910`: 1 doc, 3,500 kWh, 4,200 SEK ex VAT / 5,250 SEK inc VAT) — transport `/pallet` and `/kg` metrics are completely isolated.
7. **Human-in-the-loop correction (30s):** Edit one missing value directly in `matmissionen_shipments` and refresh the dashboard to watch coverage and ratios update live.

---

## 11. Decision log & operational guardrails

### Final decision log

| # | Decision | Resolution |
|---|---|---|
| R1 | MCP & REST access | Live via `n8n/mcp/client.mjs` (`N8N_TOKEN`) + credential binding via REST (`N8N_API_KEY`). |
| R2 | Vision routing | DeepSeek V4.1 Flash (`deepseek-v4.1-flash-1017` + 2× upscale + 62% left crop) for PNG/JPG; Anthropic `claude-sonnet-5` (`document: analyze`) for PDFs. |
| R3 | Extraction vs judgment | LLM returns printed values + quotes; `Validate and build rows` computes KPIs and decides trust. |
| R4 | Hauling weight | Chargeable weight (`Fraktgr. kg` / `Fraktdragande vikt`), verified against Invoice 3 price/kg; gross kept separately. |
| R5 | Pallet counting | Sum `PALL` + `HÖGPALL`; exclude `Engångspall`. |
| R6 | Data store | n8n Data Tables (`documents`, `shipments`, `document_types`). |
| R7 | `company` rule | External sender (`Från`/`Avsändare`/ref); `null` for Matmissionen/Stadsmission/Matcentralen; blanks valid (`COMPANY_MISSING` removed). |
| R8 | `bookedAt` rule | Freight company/issuer only if printed text; otherwise `null` + `ISSUER_NOT_FOUND` / `BOOKED_AT_MISSING`. |
| R9 | VAT convention | Printed `Pris`/`Belopp` is `priceExVat`; `priceIncVat = priceExVat × (1 + rate)`; default `0.25` (`VAT_RATE_ASSUMED`); `TOTAL == Pris` triggers `VAT_MISMATCH` without dropping row. |
| R10 | Cut-off totals | Invoice 2 row 4 (`6360529272`) -> `priceExVat = null` + `SHIPMENT_TOTAL_MISSING`. |
| R11 | Duplicates | Check `sourceHash` first, `invoiceKey` second against non-failed rows; store audit row (`status = duplicate`) with 0 shipment inserts. |
| R12 | Form intake | Single-file n8n Form (`data` + `documentType`). |
| R13 | Dashboard surface | One 8-node webhook serving HTML + `?format=json` + `?format=csv`. |
| R14 | Stretch features | Supplier/carrier quality + 5 deterministic insights + CSV/JSON API + live `energy_bill` extensibility. |
| R15 | Repo hygiene | Additive under `n8n/`; existing site code untouched. |
| R16 | Invoice 1 `fromCity` | `null` + `CITY_MISSING` (not guessed from `Kund: Stockholms Stadsmission`), plus `"Frakt N Pall <City>"` guard. |
| R17 | Invoice 3 row 4 ID | Ground truth `0010040608` verified against `Invoice example 3.png`. |
| R18 | Data Table dates | Store noon UTC (`T12:00:00.000Z`) and render in `Europe/Stockholm` to prevent midnight day-shift bugs. |

### Open items status

All open items from planning are **resolved and implemented live** (R7, R8, R9, English+Swedish flag messages, live Slice 5 `energy_bill`, Data Table manual edit flow).
