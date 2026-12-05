# Matmissionen — n8n Document Trust Pipeline

> Working document for long-term memory. Created 2026-12-05, restructured 2026-12-05 around vertical slices. Updated 2026-12-05 (Slices 0–5 complete and verified live).
> **Status: All slices (0–5) are green live.** Intake workflow `3sstoZjxxcwwhTYR` (24 nodes) and stats dashboard `84ZvBDO8AZDMGQCz` (8 nodes) are published on n8n Cloud. Images use DeepSeek V4.1 Flash (`deepseek-v4.1-flash-1017`) via `Academic Cloud` (`akKPcz37ngmBYo44`); PDFs use Anthropic `claude-sonnet-5` via Gateway credits.

**Build rule:** every slice must end with a working end-to-end demo, a repeatable test, and all earlier slices still green. No horizontal layers, no "we'll wire it later", no building the dashboard before one invoice lands.

---

## Contents

| Section | Use it when |
|---|---|
| [0. The contract](#0-the-contract) | You need the 20/80 definition, live IDs, and the acceptance headline. |
| [1. How we build: slices](#1-how-we-build-slices) | You need the slice order, definition of done, and current position. |
| [2. Slice 0 — one invoice, end to end](#2-slice-0--one-invoice-end-to-end) | You are making the first document land. |
| [3. Slice 1 — three layouts](#3-slice-1--three-layouts) | You are adding invoices 2 and 3, PDFs, and normalization guards. |
| [4. Slice 2 — duplicates](#4-slice-2--duplicates) | You are making re-uploads idempotent. |
| [5. Slice 3 — dashboard, JSON, CSV](#5-slice-3--dashboard-json-csv) | You are building the stats surface and the Excel parity test. |
| [6. Slice 4 — supplier quality + insights](#6-slice-4--supplier-quality--insights) | You are adding the cheap stretch goals. |
| [7. Slice 5 — energy bill (optional)](#7-slice-5--energy-bill-optional) | You are proving extensibility with a second document type. |
| [8. Test harness](#8-test-harness) | You need to verify a slice. |
| [9. Reference: ground truth](#9-reference-ground-truth) | You need the exact numbers for the three invoices. |
| [10. Reference: Excel mapping](#10-reference-excel-mapping) | You are changing field semantics or KPI math. |
| [11. Reference: data model](#11-reference-data-model) | You are changing Data Table schemas. |
| [12. Reference: validation rules](#12-reference-validation-rules) | You are adding or changing a flag. |
| [13. Reference: n8n ops](#13-reference-n8n-ops) | You are calling n8n from this repo. |
| [14. Repo structure](#14-repo-structure) | You are adding files. |
| [15. Demo script](#15-demo-script) | You are rehearsing or running the demo. |
| [16. Decisions, risks, open items](#16-decisions-risks-open-items) | You are unsure why something is the way it is. |

---

## 0. The contract

### One sentence

> A published live intake reads three invoice layouts with one vision call each, validates them deterministically, stores 10 traceable shipment rows, refuses duplicates, and feeds one dashboard with HTML/JSON/CSV, the five Matmissionen totals, supplier quality, and plain-language flags. Three layouts, one duplicate test, one dashboard. No human UI, no ERP, no second live document type.

### In the 20%

- Three layouts, one vision call per document.
- Deterministic validation, plain-language flags, no invented values.
- `documents` + `shipments` Data Tables with the Excel-equivalent columns.
- Duplicate detection on file hash and invoice key.
- One dashboard with HTML, `?format=json`, and CSV export.
- Supplier quality and deterministic insights (cheap stretch).
- JSON snapshots, README, demo script.

### Explicitly out (the 80% we skip)

- OCR pipeline, layout templates, per-carrier parsers.
- ML confidence model, LLM-as-judge.
- ERP/NetSuite posting.
- Multi-file batch, Drive/email intake.
- Chart library, auth, roles.
- Live energy bill unless slices 0–4 are green.
- Form-based correction workflow; Data Table edit is the correction demo.
- Forecasting, historical backfill.

### Live state (verified 2026-12-05)

| Artifact | ID / path | State |
|---|---|---|
| n8n project | `T620xqWFNre1UVwf` | live |
| MCP client | `n8n/mcp/client.mjs` | works (`tools` returns 75) |
| `documents` Data Table | `HJDH1Frpj235Z3IH` | live (3 transport docs + 1 duplicate + 1 energy bill) |
| `shipments` Data Table | `RCNYmk0aPPU0gNJj` | live (10 canonical transport shipments) |
| `document_types` Data Table | `2RYCzXgNBlaSoNC8` | seeded with `transport_invoice` + `energy_bill` |
| `01-document-intake` | `3sstoZjxxcwwhTYR` | 24 nodes, **published**, DeepSeek V4.1 Flash (`Academic Cloud`) + Anthropic PDF (`Gateway credits`) |
| Credentials | `akKPcz37ngmBYo44` | `Academic Cloud` (`httpBearerAuth`) + `Gateway credits` (`anthropicApi`) active |
| `02-stats-dashboard` | `84ZvBDO8AZDMGQCz` | 8 nodes, **published**, `/webhook/matmissionen/stats` (HTML / `?format=json` / `?format=csv`) |
| Repo JSON snapshots | `n8n/workflows/*.json` | exported (`01-document-intake.json`, `02-stats-dashboard.json`) |
| `n8n/README.md` | — | updated with live IDs, test commands, and Slice 5 notes |

### Acceptance headline

| Metric | Value |
|---|---|
| Documents / shipments | 3 / 10 |
| Pallets / hauling kg | 25 / 14,660 |
| Price ex VAT / inc VAT | 25,493.60 / 31,867.00 |
| Cost per pallet | 1,108.42 (9 costed rows) |
| Cost per kg | 1.6878 (7 complete rows) |
| Duplicate re-upload | 1 `duplicate` document row, 0 new shipments, totals unchanged |

These numbers are the demo's spine. If a change moves any of them, it must move the fixture and the test in the same commit.

---

## 1. How we build: slices

### Principles

1. **Vertical, not horizontal.** A slice goes Form → extraction → validation → storage → visible result. It does not stop at "the table is ready".
2. **Every slice is demoable.** At the end of a slice you can show a working outcome to a non-technical person.
3. **Every slice has a test.** A fixture plus a command that proves the outcome. Tests from earlier slices keep running.
4. **Smallest change that unlocks the slice.** No speculative nodes, no future document types, no chart library.
5. **Publish only when green.** `validate_workflow` → `publish_workflow` → run the fixture. If the fixture fails, the slice is not done.
6. **The LLM reads; the code judges.** No trust decision is delegated to the model.
7. **Null plus flag, never a guess.** A missing value is `null` with a message naming the document and field.

### Slice map

| Slice | E2E outcome | Demo moment | Tests | Status |
|---|---|---|---|---|
| **0** | Invoice 1 → 1 document + 2 shipments + flags | Upload, show rows and two flags | H1, C2, C3, C4 | **done** |
| **1** | Invoices 2 and 3 → 10 shipments; PDF works | Three layouts, same table shape | H2, H3, C1, C7 | **done** |
| **2** | Re-upload invoice 3 → duplicate, no double count | Upload twice, totals unchanged | H4 | **done** |
| **3** | Dashboard HTML/JSON/CSV with totals + flags | Live totals, API, spreadsheet export | H5, H6, C5, C6 | **done** |
| **4** | Supplier quality + insights (incl. cost over time) | "Who leaves out fields" | Quality + insight checks | **done** |
| **5** | Synthetic energy bill through the same pipeline | "Add a type, not a pipeline" | Energy fixture | **done** |

### Definition of done (every slice)

- [ ] `validate_workflow` passes.
- [ ] `publish_workflow` succeeds.
- [ ] The slice fixture passes against the published workflow.
- [ ] All earlier slice fixtures still pass.
- [ ] The Data Table rows match the fixture, including known nulls.
- [ ] The demo moment can be performed from the form/dashboard without manual repair.
- [ ] The plan's status table and decision log are updated.

---

## 2. Slice 0 — one invoice, end to end

### Outcome

Upload `Invoice example 1.png` through the n8n Form and get:

- 1 `documents` row for `F301591119`.
- 2 `shipments` rows: Stockholm → Örebro, Stockholm → Västerås.
- Plain-language flags for missing weight, missing VAT/total, missing issuer/haulier, and the `Kg` unit on a pallet line.

This proves the riskiest path: vision extraction and persistence. Everything else depends on it.

### Build

1. **Create the Academic Cloud credential.** In n8n: Credentials → New → *Templated Custom Auth*; header `Authorization: Bearer {{academia_key}}`; paste the key from `.env.local` (`ACADEMIA_KEY`). Select it on `Analyze with DeepSeek`.
   - **Fallback if the credential cannot be created:** switch the image branch to the Anthropic node with `claude-sonnet-5` using Gateway credits (proven on PNG). Keep the same prompt and schema. Do not block the slice on the credential.
2. **Publish** `8SCOM4HC8ACS3PP8` (`publish_workflow`).
3. **Run invoice 1** via `https://matmissionen.app.n8n.cloud/form/matmissionen-intake`.
4. **Fix Data Table mapping.** If `autoMapInputData` leaves NULLs, switch `Insert document`, `Insert shipments`, and `Insert duplicate` to `defineBelow` with explicit column mappings. Verify every column in §11.
5. **Correct the `company` rule in the prompt and validator.**
   - `company` = the **external goods supplier/sender** printed in `Från` / `Avsändare` / supplier reference.
   - If the sender is Matmissionen, Stadsmission, or Matcentralen → `company = null`.
   - Never use the customer (`Kund`) or the delivery site.
   - Ignore coloured annotation labels for `company`.
   - **Remove `COMPANY_MISSING`** from the validator; blanks are normal (the Excel has many).
6. **Apply the VAT convention** (see §10):
   - `priceExVat` = the printed price (`Pris` / `Belopp`), even when `TOTAL == Pris`.
   - `priceIncVat` = `priceExVat × (1 + vatRate)`.
   - If no rate is printed, use `validationRules.defaultVatRate = 0.25` and add `VAT_RATE_ASSUMED`.
   - If a printed total contradicts the computed inclusive amount, add `VAT_MISMATCH`.
7. **Add `UNIT_MISMATCH`** when a pallet line is measured in `Kg` and no weight is printed.
8. **Set the status rule:** `needs_review` if any error, or any review flag (missing weight, missing shipment total, VAT mismatch, low confidence); otherwise `accepted`.

### Expected result

**Document**

| Field | Value |
|---|---|
| `invoiceNumber` | `F301591119` |
| `invoiceDate` | `2026-10-28` |
| `shipmentCount` | 2 |
| `totalPallets` | 2 |
| `totalHaulingWeightKg` | 0 (no weight printed) |
| `status` | `needs_review` |

**Shipments**

| # | Date | Company | From | To | Pallets | Hauling kg | Ex VAT | Inc VAT | Per pallet |
|---|---|---|---|---|---|---|---|---|---|
| 1 | 2026-10-27 | Supplier A | null (`CITY_MISSING`) | Örebro | 1 | null | 1200.00 | 1500.00 | 1200.00 |
| 2 | 2026-10-27 | Supplier A | null (`CITY_MISSING`) | Västerås | 1 | null | 800.00 | 1000.00 | 800.00 |

**Flags that must appear**

- `WEIGHT_MISSING` ×2 — “Shipment 1 has no weight, so cost per kg cannot be calculated.”
- `UNIT_MISMATCH` — the Västerås pallet line is measured in `Kg`, not `St`; `800` is a price, not a weight.
- `HAULIER_MISSING` ×2.
- `BOOKED_AT_MISSING` ×2.
- `ISSUER_NOT_FOUND` — the carrier is a logo, not printed text.
- `INVOICE_TOTAL_MISSING` — no invoice-level total.
- `VAT_RATE_ASSUMED` ×2 — 25% is the configured transport rate; the document does not print it.

**Do not** flag `COMPANY_MISSING`; Company is present for both shipments.

### Tests

- **H1** — the document and both shipments match the fixture above.
- **C2** — a malformed model response produces one `failed` document row, zero shipments, and `EXTRACTION_PARSE_FAILED`.
- **C3** — missing weight stays `null`; it is never `0`, gross weight, or inferred from the price.
- **C4** — every expected Data Table column is populated; no unexpected NULLs.

### Demo moment

Upload invoice 1, open the Data Tables, and read two flags aloud: “No weight, so cost per kg cannot be calculated” and “the Västerås line says Kg but it is a pallet transport”.

### Exit

Published workflow, green execution, fixture match, and the flags above visible. No invoices 2/3, no duplicate branch, no dashboard.

### Not in this slice

Invoices 2 and 3, PDF upload, duplicate detection, stats, supplier quality.

---

## 3. Slice 1 — three layouts

### Outcome

All three sample invoices produce the same canonical shape: **10 shipments, 25 pallets, 14,660 kg**. The dashboard can be built on stable data.

### Build

1. **Run invoice 2** and fix extraction/normalization:
   - Sum `PALL` + `HÖGPALL`; exclude `Engångspall`.
   - Use chargeable weight (`Fraktgr. kg`), keep gross separately.
   - Shipment 4's total is cut off → `printedTotal = null`, `SHIPMENT_TOTAL_MISSING`; never invent it.
   - Shipment 1 is dated `2026-03-06`, seven months before the others → `DATE_CLUSTER_OUTLIER`.
   - Sender is Matcentralen → `company = null`.
2. **Run invoice 3** and fix:
   - Chargeable weights 1600/1560/3120/4680; hauler A/B/C.
   - VAT 25% with `TOTAL == Pris` → `VAT_MISMATCH`; still populate ex and inc.
   - `fromCity` from the reference (`Mm Västerås …`) where possible, with `fromCitySource: reference`; if the crop loses it, flag `CITY_MISSING` rather than guess.
3. **Keep the evidence guard:** if the structured `fromCity` contradicts the model's own `fromTo` quote, use the quote and add `FROM_CITY_CORRECTED_FROM_EVIDENCE`.
4. **PDF branch:** convert invoice 1 to PDF, upload it, and confirm the same two rows through `Analyze PDF`. If the Anthropic PDF path fails, the slice is not done.
5. **Unknown type:** submit with `energy_bill` before a config row exists → `UNKNOWN_DOCUMENT_TYPE`, no crash.

### Expected results

**Invoice 2 (`100248696`, page 2/3)**

| # | Date | Company | From | To | Pallets | Gross kg | Chargeable kg | Ex VAT |
|---|---|---|---|---|---|---|---|---|
| 1 | 2026-03-06 | null | Malmö | Kalmar | 2 | 650 | 740 | 1912.32 |
| 2 | 2026-10-12 | null | Malmö | Trollhättan | 2 | 750 | 1110 | 3662.83 |
| 3 | 2026-10-19 | Supplier C | Västervik | Trollhättan | 3 | 450 | 1110 | 3182.14 |
| 4 | 2026-10-19 | Supplier C | Västervik | Linköping | 2 | 300 | 740 | **null** |

Flags: `SHIPMENT_TOTAL_MISSING`, `DATE_CLUSTER_OUTLIER`, `INVOICE_DATE_MISSING`, `INVOICE_TOTAL_MISSING`, `ISSUER_NOT_FOUND`, `HAULIER_MISSING`, `VAT_RATE_ASSUMED`.

**Invoice 3 (`230406`)**

| # | Date | Company | From | To | Pallets | Gross kg | Chargeable kg | Hauler | Ex VAT | Inc VAT |
|---|---|---|---|---|---|---|---|---|---|---|
| 1 | 2026-10-21 | Supplier A | Västerås (reference) | Trollhättan | 2 | 425 | 1600 | Hauler A | 1911.15 | 2388.94 |
| 2 | 2026-10-22 | null | Västerås | Västerås | 2 | 820 | 1560 | Hauler B | 1184.39 | 1480.49 |
| 3 | 2026-10-22 | null | Linköping | Linköping | 4 | 1400 | 3120 | Hauler C | 2937.77 | 3672.21 |
| 4 | 2026-10-22 | null | Örebro | Örebro | 6 | 820 | 4680 | Hauler C | 8703.00 | 10878.75 |

Flags: `VAT_MISMATCH` ×4, `INVOICE_DATE_MISSING`, `INVOICE_TOTAL_MISSING`, `ISSUER_NOT_FOUND`, `BOOKED_AT_MISSING`. Row 1's origin comes from the reference (`fromCitySource: reference`); if the crop loses it, `CITY_MISSING` is acceptable — never guess the city.

**Combined**

| Metric | Value |
|---|---|
| Documents / shipments | 3 / 10 |
| Pallets | 25 |
| Hauling kg | 14,660 |
| Price ex VAT | 25,493.60 |
| Price inc VAT | 31,867.00 |

### Tests

- **H2** — invoice 2 fixture matches, including the null total.
- **H3** — invoice 3 fixture matches, including VAT and chargeable weights.
- **C1** — invoice 1 as PDF produces the same rows as PNG.
- **C7** — unknown document type produces a clean flag, not a crash.
- Slice 0 fixture still passes.

### Demo moment

Upload all three invoices; show that the same columns fill from three different layouts; point at the cut-off total and the VAT mismatch.

### Exit

All three fixtures pass, PDF matches PNG, and the total is 10 shipments / 25 pallets / 14,660 kg.

### Not in this slice

Duplicate handling, dashboard, supplier quality.

---

## 4. Slice 2 — duplicates

### Outcome

Re-uploading invoice 3 creates **one** `duplicate` document row, **zero** new shipment rows, and does not change the dashboard totals.

### Build

1. `invoiceKey = (issuer || 'unknown') + '|' + (invoiceNumber || sourceHash)`.
2. Lookup `documents` by `sourceHash` **or** `invoiceKey`.
3. Make `Is duplicate?` robust when the lookup returns no row: `alwaysOutputData` plus an explicit `id` check.
4. Duplicate branch:
   - Insert a document row with `status = 'duplicate'`.
   - Add `DUPLICATE_DOCUMENT` with a plain message.
   - Do **not** insert shipments.
5. Stats exclude `status = 'duplicate'` (Slice 3).

### Expected

- Second upload of invoice 3: 1 duplicate document row, 0 shipments, totals unchanged.
- Same invoice number from a different scan: also duplicate.
- Same file under a different name: duplicate by hash.

### Tests

- **H4** — re-upload invoice 3; assert the duplicate row and unchanged counts.
- Run the check twice to prove idempotency.

### Demo moment

Upload invoice 3 again, show `DUPLICATE_DOCUMENT`, refresh the dashboard, totals unchanged.

### Exit

Duplicate branch works on a real re-upload; slice 1 fixtures still pass.

---

## 5. Slice 3 — dashboard, JSON, CSV

### Outcome

One published dashboard workflow serves:

- `GET /webhook/matmissionen/stats` → HTML.
- `?format=json` → the aggregate object.
- `?format=csv` → one row per shipment with the Excel columns.

### Build

1. Webhook → read `documents` and `shipments` → filter `status != 'duplicate'`.
2. Deterministic aggregator Code node:
   - Volume: documents, shipments, pallets, hauling kg.
   - Cost: ex VAT, inc VAT, cost per pallet, cost per kg.
   - By destination city, then origin city.
   - By company and by `bookedAt`.
   - Flags grouped by code and document.
   - Coverage: rows with a price, with weight, with both.
3. **KPI rule:** volume counts every shipment; each cost ratio uses only rows where both sides are known.
   - Cost per pallet: rows with price + pallets.
   - Cost per kg: rows with price + hauling weight.
   - Show coverage next to every ratio.
4. HTML: headline cards, totals table, city table, flags list, simple CSS bars.
5. JSON: the same aggregate object used by the HTML.
6. CSV columns (exact Excel order, plus audit):
   `Date of shipment, Company, From, To, Booked at, Haulage contractor, No. of pallets, Hauling weight, Price excluding VAT, Price including VAT, Price per pallet ex VAT, Price per Hauling KG ex VAT, Document ID, Invoice number, Status, Flags`.
7. CSV quoting: comma-safe, no formula injection (prefix `=`, `+`, `-`, `@` with `'`).

### Expected totals

| Metric | Value |
|---|---|
| Documents / shipments | 3 / 10 |
| Pallets / kg | 25 / 14,660 |
| Ex VAT / inc VAT | 25,493.60 / 31,867.00 |
| Cost per pallet | 1,108.42 (23 costed pallets) |
| Cost per kg | 1.6878 (13,920 costed kg; 7 complete rows) |
| Coverage | cost/pallet 9/10; cost/kg 7/10 |
| Duplicate rows in stats | 0 |

### Excel parity test (H6)

The 36-row Excel is **not** the 3-invoice acceptance set; it is a September dataset. Use it to prove the aggregator's definitions:

| Excel total | Expected |
|---|---|
| Pallets | 147 |
| Hauling kg | 92,090 |
| Ex VAT | 90,994.46 |
| Inc VAT | 113,743.07 |
| Cost per pallet | 619.01 |
| Cost per kg | 0.9881 |

If the aggregator matches these, the KPI definitions are correct. If it matches the 3-invoice totals but not the Excel, the definitions are wrong.

### Tests

- **H5** — HTML, JSON, and CSV agree on the totals.
- **H6** — Excel parity test passes.
- **C5** — empty tables render an empty state, not a crash.
- **C6** — rows with null price/weight do not break the aggregator.
- Slice 0–2 fixtures still pass.

### Demo moment

Open the dashboard, show the five totals, by-city and flag sections; hit `?format=json`; download the CSV and open it.

### Exit

Dashboard reflects the Data Tables on refresh; JSON/CSV stable; H6 green.

### Not in this slice

Supplier quality table, insights, energy bill.

---

## 6. Slice 4 — supplier quality + insights

### Outcome

The dashboard adds a per-supplier quality view and two deterministic plain-language insights. This is the cheap stretch: it reuses the aggregates from Slice 3.

### Build

1. **Quality by `company`** (the goods supplier):
   - Documents, shipments, flag rate, missing-field rate, cost per pallet, cost per kg.
   - Blanks are shown as “Internal / unspecified”, not dropped.
2. **Quality by `bookedAt`** where present; otherwise “Unidentified carrier”. This is where the brief's “per supplier” story lives when the carrier is printed.
3. **Insights** (deterministic templates, no LLM):
   - Coverage: “Supplier A: 2 of 2 shipments have no weight; cost per kg covers 0 of 2.”
   - Completeness: “Invoice 100248696: 1 of 4 shipments has no total.”
   - Consistency: “4 of 10 shipments have ambiguous VAT; the headline cost is as printed.”
   - Outlier: “Invoice 100248696 has a shipment dated 2026-03-06, seven months before the others.”
4. Only emit an insight when the underlying count is non-zero. No filler.

### Tests

- Quality table matches the fixture counts.
- Insights contain the expected phrases for the three samples.
- Slice 3 totals unchanged.

### Demo moment

“Supplier A never prints weight; Invoice 100248696 has the missing total; four shipments have ambiguous VAT.” Then show the insight text (plus weekly cost-over-time trend).

### Exit

Dashboard still passes slice 3; insights are traceable to aggregate counts.

---

## 7. Slice 5 — energy bill (optional)

### Outcome

A synthetic energy bill goes through the same intake, classified as `energy_bill`, extracted with its own config, stored in the same tables, and separated in the dashboard.

### Build

1. Add a `document_types` row:
   - `typeKey = 'energy_bill'`
   - `prompt`, `schema_object`, `requiredFields_object`, `validationRules_object`
   - Fields: supplier, invoice number, invoice date, period start/end, meter point, kWh, amount ex VAT, VAT, amount inc VAT.
2. Generate one synthetic bill with CraftMyPDF, or use a fixture image.
3. Run it; confirm classification, extraction, flags, and storage.
4. Dashboard: split transport vs energy totals by `documentType`.
5. **Do not** rebuild the intake. If the pipeline needs a new node for energy, the extensibility claim is false.

### Tests

- Energy fixture matches.
- The transport slices still pass.
- Dashboard shows both types without mixing cost per pallet/kg.

### Exit

Optional. Only start when slices 0–4 are green. If time is short, show the config row and skip the live run; say so explicitly in the demo.

---

## 8. Test harness

### Layers

| Layer | What it proves | Command |
|---|---|---|
| Fixture unit test | The deployed Code node's normalization/validation/aggregation matches expected JSON | `node n8n/tests/run-unit.mjs` |
| Intake E2E | Published form → execution → rows | `node n8n/tests/run-intake.mjs invoice-1` |
| Dashboard E2E | Webhook JSON/CSV matches the intake rows | `node n8n/tests/run-dashboard.mjs` |

### Fixture format

`n8n/tests/fixtures/invoice-1.expected.json`:

```json
{
  "document": { "invoiceNumber": "F301591119", "shipmentCount": 2, "status": "needs_review" },
  "shipments": [
    { "date": "2026-10-27", "company": "Supplier A", "from": "Stockholm", "to": "Örebro", "pallets": 1, "haulingKg": null, "exVat": 1200.0, "incVat": 1500.0 }
  ],
  "flagCodes": ["WEIGHT_MISSING", "UNIT_MISMATCH", "INVOICE_TOTAL_MISSING"]
}
```

Keep only stable fields in the fixture; do not snapshot timestamps or model prose.

### Unit tests against the deployed code

`run-unit.mjs` fetches the workflow with `get_workflow_details`, extracts the `jsCode` of `Validate and build rows` (and later the aggregator), runs it in Node with mocked `$input` / `$`, and compares the result to the fixture. This tests exactly what n8n runs, with no duplicate implementation.

If the mock wrapper takes more than an hour, fall back to pure spec functions in `n8n/tests/lib/` and keep them in sync with the node. Do not skip the fixture.

### E2E tests

1. POST the file to the published form URL.
2. Wait for the newest execution (`search_workflow_executions`).
3. Read `get_workflow_execution` with `nodeNames: ["Validate and build rows"]`, `includeData: true`.
4. Compare to the fixture.
5. For dashboard tests, GET `?format=json` and compare totals; GET `?format=csv` and check the header plus row count.

### Hygiene

- Use `sourceHash` to find rows; it is deterministic.
- For duplicate tests, run the first upload, then the second, and assert counts.
- Clear the Data Tables before a full acceptance run, or use a `batchId` and filter.
- Never commit the token; the client reads `N8N_TOKEN` from `.env.local`.

---

## 9. Reference: ground truth

### 9.1 Excel target

`Excel Sheet Hack4Good Matmissionen.xlsx` has 36 rows, September 2026, columns:

`Date of shipment | Company | From | To | Booked at | Haulage contractor | No. of pallets | Hauling weight | Price excluding VAT | Price including VAT | Price per pallet ex VAT | Price per Hauling KG ex VAT`

Totals: **147 pallets, 92,090 kg, 90,994.46 ex VAT, 113,743.07 inc VAT, 619.01 per pallet, 0.9881 per kg.**

This is an aggregator test set, not the 3-invoice acceptance set.

### 9.2 Invoice 1 — `F301591119` (Supplier A)

Header: customer code `15042`, date `261028` = 2026-10-28, customer Stockholms Stadsmission, reference Markus Marklund, orders `2065247` and `2065254`.

| # | Order | Delivery date | From | To | Line | Qty | Unit | Price |
|---|---|---|---|---|---|---|---|---|
| 1 | 2065247 | 2026-10-27 | null | Örebro | Frakt 1 Pall Örebro | 1 | St | 1200.00 |
| 1b | 2065247 | | | | Engångspall | 2 | St | 0.00 |
| 2 | 2065254 | 2026-10-27 | null | Västerås/Eskilstuna | Frakt 1 Pall Västerås/Eskilstuna | 1 | **Kg** | 800.00 |
| 2b | 2065254 | | | | Engångspall | 1 | St | 0.00 |

Trust issues: no weight, unit `Kg` on a pallet line, no invoice total, no VAT, no explicit hauler, no printed issuer, `Engångspall` must not count as a pallet.

### 9.3 Invoice 2 — `100248696` (Supplier C), page 2/3

Columns: `Lastn.datum | Fraktdelsnr | Avsändare/Lossningsort | Mottagare/Leveransort | Ordernr | Tjänst | Temp`, then `Kollslag | Antal kolli | Brutto kg | PPL | Fraktgr. kg`, then article charges.

| # | Date | Fraktdelsnr | From | To | Service/Temp | Pallets | Gross kg | Chargeable kg | Price |
|---|---|---|---|---|---|---|---|---|---|
| 1 | **2026-03-06** | 6316665865 | Malmö (Matcentralen) | Kalmar (Matcentralen) | STYCKEGODS / Torrt | 2.0 PALL | 650 | 740 | 1912.32 |
| 2 | 2026-10-12 | 6359194203 | Malmö (Matcentralen) | Trollhättan (Matmissionen) | STYCKEGODS / Kylt | 1.0 PALL + 1.0 HÖGPALL | 750 | 1110 | 3662.83 |
| 3 | 2026-10-19 | 6360483520 | Västervik | Trollhättan (Matmission) | STYCKEGODS / Fryst | 3.0 PALL | 450 | 1110 | 3182.14 |
| 4 | 2026-10-19 | 6360529272 | Västervik | Linköping (Matmissionen) | STYCKEGODS / Fryst | 2.0 PALL | 300 | 740 | **cut off** |

Trust issues: page 2 of 3, no invoice total/date; row 1 is seven months earlier; row 1 is Matcentralen → Matcentralen; header `Antal kolli 1.0` vs two pallet lines; gross ≠ chargeable; row 4 total cut off.

### 9.4 Invoice 3 — `230406` (green truck)

Header: `Faktura 230406`. Columns: `Sändningsnummer | Transportdatum | Antal kolli | Referens | Avsändare | Mottagare | Vikt | Volym | Flakmeter | Fraktdragande vikt | Transporttjänst | Tillval | Klimatpåverkan | Pris | VAT | TOTAL`.

| # | Sändningsnr | Date | Pallets | From | To | Gross kg | Chargeable kg | Hauler | Price | VAT | TOTAL |
|---|---|---|---|---|---|---|---|---|---|---|---|
| 1 | 6763503817 | 2026-10-21 | 2 | Västerås (Supplier A) | Trollhättan | 425 | 1600 | Hauler A | 1911.15 | 25% | 1911.15 |
| 2 | 0010042091 | 2026-10-22 | 2 | Västerås (Matmissionen) | Västerås | 820 | 1560 | Hauler B | 1184.39 | 25% | 1184.39 |
| 3 | 0010043768 | 2026-10-22 | 4 | Linköping (Matmissionen) | Linköping | 1400 | 3120 | Hauler C | 2937.77 | 25% | 2937.77 |
| 4 | 0010040608 | 2026-10-22 | 6 | Örebro (Matmissionen) | Örebro | 820 | 4680 | Hauler C | 8703.00 | 25% | 8703.00 |

Trust issues: `Pris == TOTAL` with VAT 25%; no invoice date/total; issuer is a green truck logo, not printed text; row 1 origin is encoded in a cut-off reference; gross vs chargeable confirms the KPI uses chargeable weight.

### 9.5 Extraction model reference

- **Primary:** DeepSeek V4.1 Flash, `deepseek-v4.1-flash-1017`, Academic Cloud `POST https://chat-ai.academiccloud.de/v1/chat/completions`.
- **Credential:** `Academic Cloud` (Templated Custom Auth, `Authorization: Bearer {{academia_key}}`), key `ACADEMIA_KEY` in `.env.local`.
- **Request:** `response_format: {"type":"json_object"}`, `temperature: 0`, `max_tokens: 8192`, `chat_template_kwargs: {"enable_thinking": false}`.
- **Images:** 2× upscale + left-column crop (62% width) as a second image. Native resolution merges two-line pallet/weight rows.
- **PDFs:** Anthropic `claude-sonnet-5` via Gateway credits, `document: analyze`.
- **Gemini:** baseline/fallback only; current model `gemini-4-hydrogen`; 2.5/3.5 Flash are legacy.
- **Harness:** `n8n/experiments/academia-extract-test.py`; raw outputs in `n8n/experiments/results/invoice-{1,2,3}.academia.json`.
- **Known guard:** DeepSeek's structured `fromCity` can contradict its own evidence quote. The code trusts the quote and flags `FROM_CITY_CORRECTED_FROM_EVIDENCE`.

### 9.6 Extraction contract

- Extract **printed** values only. No computed invoice totals, no inferred dates/weights.
- Per document: `printedTotalExVat`, `printedTotalIncVat` (only if printed), `vatRate`, `shipments`, `warnings`, `documentConfidence`.
- Per shipment: `printedTotal`, `printedTotalSource` (`printed` / `computed_from_lines` / `missing`), `vatRate`, `vatAmount`, `priceExVat`, `priceIncVat`, `priceBasis` (`ex_vat` / `inc_vat` / `ambiguous` / `unknown`), `fromCitySource` / `toCitySource`, plus evidence quotes.
- The deterministic Code node computes sums, derived KPIs, and all flags. The LLM never decides trust.

---

## 10. Reference: Excel mapping

### 10.1 Evidence from the Excel

I parsed all 36 rows. The value sets are:

- **Company:** `Supplier A`, `Supplier B`, or blank.
- **Booked at:** `Freight company A/B/C`.
- **Haulage contractor:** `Hauler A/B/C`.
- **Price including VAT = 1.25 × Price excluding VAT** on every row.

`Company` does not correlate with `Booked at` or `Haulage contractor`. It correlates with the sender side:

- Invoice 1: `Från: Supplier A`
- Invoice 2: `Kundens Referens: Supplier C` (the annotation identifies the transport supplier; the goods sender is Matcentralen)
- Invoice 3: `Avsändare: Supplier A` (row 1), `Matmissionen` (rows 2–4)

### 10.2 Canonical mapping

| Excel column | Canonical field | Rule |
|---|---|---|
| Date of shipment | `shipmentDate` | ISO after normalizing `Lev.dat`, `Lastn.datum`, `Transportdatum`, `261028`. |
| Company | `company` | External goods supplier/sender from `Från` / `Avsändare` / supplier reference. Null for Matmissionen/Stadsmission/Matcentralen. Never the customer or delivery site. Blank is normal. |
| From | `fromCity` | Sender city / lossningsort / reference. |
| To | `toCity` | Receiver city / leveransort. |
| Booked at | `bookedAt` | Freight company/issuer **if printed**. Otherwise null + `BOOKED_AT_MISSING` / `ISSUER_NOT_FOUND`. |
| Haulage contractor | `haulageContractor` | Printed hauler (`Transporttjänst` values `Hauler A/B/C`). Otherwise null + `HAULIER_MISSING`. |
| No. of pallets | `pallets` | Sum of PALL + HÖGPALL; exclude `Engångspall`. |
| Hauling weight | `haulingWeightKg` | Chargeable weight (`Fraktgr. kg`, `Fraktdragande vikt`). Gross is stored separately and not used for the KPI. |
| Price excluding VAT | `priceExVat` | The printed price/amount (`Pris`, `Belopp`), even when `TOTAL == Pris`. |
| Price including VAT | `priceIncVat` | `priceExVat × (1 + vatRate)`; default rate 0.25 when none is printed, flagged `VAT_RATE_ASSUMED`. |
| Price per pallet ex VAT | `pricePerPalletExVat` | `priceExVat / pallets`, full precision. |
| Price per Hauling KG ex VAT | `pricePerKgExVat` | `priceExVat / haulingWeightKg`, full precision. |

### 10.3 VAT convention

Why it matters: the target column is explicitly `Price excluding VAT`. Invoice 230406 prints `Pris`, `VAT 25%`, and `TOTAL` with `TOTAL == Pris`. If that price is actually inclusive, every cost KPI is 25% wrong. That contradiction is the deliverable, not a blocker.

Resolution:

- Treat the printed `Pris`/`Belopp` as the ex-VAT base.
- Derive inclusive VAT at the printed rate; if no rate is printed, use the config default 0.25 and flag `VAT_RATE_ASSUMED`.
- If a printed total contradicts the derived inclusive amount, flag `VAT_MISMATCH`.
- Never exclude a shipment from the statistics just because VAT is ambiguous; show it with the flag and coverage.

### 10.4 KPI math

- Volume KPIs count every shipment.
- Cost per pallet uses rows with a price and pallets.
- Cost per kg uses rows with a price and hauling weight.
- Coverage is always displayed.
- Three-invoice values: `25,493.60 / 31,867.00 ex/inc`, `1,108.42 per pallet` (23 costed pallets), `1.6878 per kg` (13,920 costed kg).
- Excel parity: `90,994.46 / 113,743.07`, `619.01 per pallet`, `0.9881 per kg`.

---

## 11. Reference: data model

### 11.1 `documents` Data Table (`HJDH1Frpj235Z3IH`)

| Column | Type | Notes |
|---|---|---|
| `documentId` | string | SHA-256 prefix + timestamp; duplicate rows get a suffix. |
| `documentType` | string | `transport_invoice`, `energy_bill`. |
| `sourceFile` | string | Original file name. |
| `sourceHash` | string | SHA-256 of the bytes. |
| `invoiceKey` | string | `issuer|invoiceNumber` (or hash fallback). |
| `batchId` | string | Optional test/demo batch. |
| `issuer` | string | Carrier if printed. |
| `invoiceNumber` | string | As printed. |
| `invoiceDate` | date | ISO if printed. |
| `currency` | string | `SEK` expected. |
| `printedTotalExVat` | number | Only if printed. |
| `printedTotalIncVat` | number | Only if printed. |
| `shipmentCount` | number | Rows extracted. |
| `totalPallets` | number | Sum of shipments. |
| `totalHaulingWeightKg` | number | Sum of chargeable weight. |
| `confidence` | number | 0–1 from the model. |
| `status` | string | `accepted`, `needs_review`, `duplicate`, `failed`. |
| `flags_object` | string | JSON array of flags. |
| `rawExtraction_object` | string | Raw model JSON for audit. |

### 11.2 `shipments` Data Table (`RCNYmk0aPPU0gNJj`)

| Column | Type | Notes |
|---|---|---|
| `documentId` | string | Parent. |
| `shipmentKey` | string | `invoiceKey|shipmentId` or a stable field hash. |
| `shipmentId` | string | `Fraktdelsnr` / `Sändningsnummer`. |
| `shipmentDate` | date | ISO. |
| `company` | string | External goods supplier/sender; null for internal. |
| `fromCity` | string | Normalized. |
| `toCity` | string | Normalized. |
| `bookedAt` | string | Freight company/issuer if printed. |
| `haulageContractor` | string | Explicit hauler. |
| `pallets` | number | Sum of pallet lines. |
| `grossWeightKg` | number | Stored, not used for KPI. |
| `haulingWeightKg` | number | Chargeable weight. |
| `priceExVat` | number | Printed price; populated even when VAT is ambiguous. |
| `priceIncVat` | number | Derived from the rate or the config default. |
| `vatRate` | number | 0.25 expected for transport. |
| `pricePerPalletExVat` | number | Derived. |
| `pricePerKgExVat` | number | Derived. |
| `reference` | string | Raw reference. |
| `service` | string | `STYCKEGODS`, etc. |
| `temperature` | string | `Torrt`, `Kylt`, `Fryst`. |
| `volumeM3` | number | `Volym`. |
| `co2Kg` | number | `Klimatpåverkan`. |
| `confidence` | number | 0–1. |
| `flags_object` | string | JSON array. |
| `status` | string | `accepted`, `needs_review`, `duplicate`. |

### 11.3 `document_types` Data Table (`2RYCzXgNBlaSoNC8`)

| Column | Type | Notes |
|---|---|---|
| `typeKey` | string | `transport_invoice`, `energy_bill`. |
| `displayName` | string | Human name. |
| `matchHints` | string | Keywords for classification. |
| `schema_object` | string | JSON Schema for extraction. |
| `prompt` | string | Extraction prompt. |
| `requiredFields_object` | string | Required canonical fields. |
| `validationRules_object` | string | Thresholds, `defaultVatRate`. |
| `enabled` | boolean | Toggle. |

Adding a type = one config row + prompt/schema/normalizer. The intake workflow is unchanged.

---

## 12. Reference: validation rules

Each flag: `{ code, severity, field, message, evidence, shipmentId? }`. The message names the document, the field, and the consequence in plain words.

| Code | Severity | Review? | Rule |
|---|---|---|---|
| `EXTRACTION_PARSE_FAILED` | error | yes | Model output is not valid JSON. |
| `INVOICE_NUMBER_MISSING` | error | yes | No invoice number. |
| `INVOICE_DATE_MISSING` | warning | no | No invoice date. |
| `INVOICE_TOTAL_MISSING` | warning | no | No invoice-level total. |
| `SHIPMENT_TOTAL_MISSING` | error | yes | A shipment total is not printed and cannot be derived. |
| `LINE_SUM_MISMATCH` | error | yes | Sum of shipment prices ≠ a printed invoice total (tolerance 0.05). |
| `VAT_MISMATCH` | warning | yes | Printed total ≠ `priceExVat × (1 + vatRate)`. |
| `VAT_RATE_ASSUMED` | warning | no | No rate printed; the configured default was applied. |
| `UNIT_MISMATCH` | warning | yes | A pallet line is measured in `Kg` and no weight is printed. |
| `ZERO_OR_NEGATIVE` | error | yes | Pallets, weight, or price ≤ 0. |
| `ODD_VALUE` | warning | no | Price per pallet/kg or weight per pallet outside configurable bounds. |
| `DATE_OUT_OF_RANGE` | warning | no | Shipment date > 30 days before the invoice date or outside the batch period. |
| `DATE_CLUSTER_OUTLIER` | warning | yes | One shipment date far from the other shipments on the same invoice. |
| `DUPLICATE_DOCUMENT` | error | terminal | Same hash or invoice key already stored. |
| `DUPLICATE_SHIPMENT` | warning | no | Same shipment key already stored. |
| `UNKNOWN_DOCUMENT_TYPE` | error | yes | Classifier cannot match a configured type. |
| `ISSUER_NOT_FOUND` | warning | no | Issuer name not visible; `Booked at` cannot be filled. |
| `BOOKED_AT_MISSING` | warning | no | No carrier/issuer for Booked at. |
| `HAULIER_MISSING` | warning | no | No explicit haulage contractor. |
| `CITY_MISSING` | warning | no | Origin/destination not found; not guessed. |
| `PALLET_COUNT_INCONSISTENT` | warning | no | Header count ≠ sum of kolli lines. |
| `CUSTOMER_MISMATCH` | warning | no | Sender/receiver is not Matmissionen/Stadsmission (e.g. Matcentralen). |
| `LOW_CONFIDENCE` | warning | yes | Extraction confidence < 0.70. |
| `CURRENCY_MISMATCH` | error | yes | Currency not SEK. |
| `FROM_CITY_CORRECTED_FROM_EVIDENCE` | warning | no | Structured city contradicted the model's quote; the quote won. |

**Removed:** `COMPANY_MISSING`. The Excel legitimately has blanks, and internal senders are null by design.

### Status logic

- `failed` — extraction/parse failure.
- `duplicate` — exact duplicate or same invoice already stored.
- `needs_review` — any `error`, or any “Review? yes” flag, or confidence < 0.70.
- `accepted` — otherwise.

“Accepted” means accepted into the canonical Data Table, not posted to an ERP. There is no ERP in this challenge.

---

## 13. Reference: n8n ops

### MCP client

- Instance: `https://matmissionen.app.n8n.cloud`
- MCP endpoint: `https://matmissionen.app.n8n.cloud/mcp-server/http`
- Token: `N8N_TOKEN` in `.env.local` (never print or commit).
- Client: `n8n/mcp/client.mjs` (Node, no dependencies).

```sh
node n8n/mcp/client.mjs tools
node n8n/mcp/client.mjs call search_workflows '{"projectId":"T620xqWFNre1UVwf","query":""}'
node n8n/mcp/client.mjs call get_workflow_details '{"workflowId":"8SCOM4HC8ACS3PP8"}'
node n8n/mcp/client.mjs call get_data_table_rows '{"projectId":"T620xqWFNre1UVwf","dataTableId":"HJDH1Frpj235Z3IH","limit":5}'
node n8n/mcp/client.mjs validate n8n/workflows/01-document-intake.ts
node n8n/mcp/client.mjs create n8n/workflows/01-document-intake.ts "Matmissionen document intake" "description"
```

### Builder flow

1. `get_workflow_sdk_reference`
2. `get_workflow_best_practices`
3. `search_nodes` + `get_node_types` for every node
4. Write Workflow SDK TypeScript
5. `validate_workflow`
6. `create_workflow_from_code`
7. `publish_workflow`
8. Submit the form or execute, then `get_workflow_execution`

### Credentials / models

| Need | Use | Notes |
|---|---|---|
| Image extraction | DeepSeek V4.1 Flash via `Analyze with DeepSeek` | Requires the `Academic Cloud` credential. If it cannot be created, fall back to Anthropic `claude-sonnet-5` via Gateway credits. |
| PDF extraction | Anthropic `claude-sonnet-5`, `document: analyze` | Gateway credits; no API key. |
| PNG/JPG | `image: analyze` | `document: analyze` rejects `image/png`. |
| Synthetic docs | CraftMyPDF key in `.env.local` | Optional energy-bill fixture. |
| Gemini fallback | `gemini-4-hydrogen` + `GOOGLE_GENERATIVE_AI_API_KEY` | Experiment only; 2.5/3.5 Flash are legacy. |

### SDK constraints

- No `.join()`, no native array/string methods in SDK-embedded code.
- Embedded JS must be template literals; escape regex backslashes (`\\d`, `\\s`, `\\x60{3}` for triple backticks).
- `create_workflow_from_code` does not publish.
- Form file binary is `binary.data` with `mimeType` and `fileName`; one file per submission.
- Data Table `autoMapInputData` may silently drop fields. If rows have NULLs, switch to `defineBelow`.
- `get_data_table_rows` requires `projectId` as well as `dataTableId`.
- The Anthropic node **must** have `modelId`, or publish fails.

---

## 14. Repo structure

```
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
  tests/
    fixtures/
      invoice-1.expected.json
      invoice-2.expected.json
      invoice-3.expected.json
      excel-rows.json
      energy-bill.expected.json
    run-unit.mjs
    run-intake.mjs
    run-dashboard.mjs
  experiments/
    academia-extract-test.py
    gemini-extract-test.py
    probe-image-preprocess.ts
    results/
  prompts/
    transport-invoice.md
    energy-bill.md
```

- JSON snapshots are the deliverable the user asked for; the `.ts` SDK files are what the MCP builder consumes.
- `experiments/` is evidence, not production. Do not extend it.
- `tests/` is part of the deliverable, not optional.

---

## 15. Demo script

Target ~6 minutes.

1. **Slice 0 — one invoice (60s).** Upload invoice 1. Open the Data Tables: 1 document, 2 shipments, flags. Read two flags aloud.
2. **Slice 1 — three layouts (90s).** Upload invoices 2 and 3. Show 10 shipments, 25 pallets, 14,660 kg. Point at the cut-off total and the VAT mismatch.
3. **Slice 2 — duplicate (45s).** Re-upload invoice 3. Show `DUPLICATE_DOCUMENT`, 0 new shipments, totals unchanged.
4. **Slice 3 — dashboard (90s).** Open the HTML dashboard: totals, cost per pallet, cost per kg, by city, flags. Hit `?format=json`; download the CSV.
5. **Slice 4 — quality + insights (45s).** Show supplier quality and two insights: “Supplier A never prints weight”; “4 shipments have ambiguous VAT”.
6. **Slice 5 — extensibility (30s, optional).** Show the `energy_bill` config row and, if green, upload the synthetic bill.
7. **Human correction (30s).** Edit a flagged row in the Data Table, refresh the dashboard.
8. **Close (30s).** What we deliberately did not build, and why.

---

## 16. Decisions, risks, open items

### Decision log

| # | Decision | Resolution |
|---|---|---|
| R1 | MCP access | Live; `N8N_TOKEN` in `.env.local`; see §13. |
| R2 | Image model | DeepSeek V4.1 Flash (`deepseek-v4.1-flash-1017`) via `Academic Cloud` (`akKPcz37ngmBYo44`, 2× upscale + 62% left crop) for images; Anthropic `claude-sonnet-5` via Gateway credits for PDFs (`document: analyze`). |
| R16 | Invoice 1 `fromCity` | `null` + `CITY_MISSING` (not guessed from `Kund: Stockholms Stadsmission`, per Principle 7). |
| R17 | Invoice 3 row 4 ID | Corrected ground truth typo `0010046068` → `0010040608` matching `Invoice example 3.png`. |
| R18 | Data Table dates | Store `YYYY-MM-DDT12:00:00.000Z` on `date` columns and format in `Europe/Stockholm` (`sv-SE`) in dashboard to prevent UTC-1 midnight day shifts. |
| R3 | Extraction contract | Printed values only; missing = `null` + flag; deterministic Code node decides trust. |
| R4 | Hauling weight | Chargeable weight (`Fraktgr. kg`, `Fraktdragande vikt`), verified by price/kg sanity on invoice 3. |
| R5 | Pallets | Sum of `PALL` + `HÖGPALL`; exclude `Engångspall`. |
| R6 | Store | n8n Data Tables (`documents`, `shipments`, `document_types`); no Google Sheets credential. |
| R7 | Company | External goods supplier/sender (`Från`/`Avsändare`); null for Matmissionen/Stadsmission/Matcentralen; never the customer or delivery site; blank is normal. |
| R8 | Booked at | Freight company/issuer if printed; otherwise null + flag. Red annotations are not used. |
| R9 | VAT | Printed price is the ex-VAT base; derive inc at the printed rate; default 25% when none is printed, flagged; `TOTAL == Pris` is a `VAT_MISMATCH`, not a reason to drop the row. |
| R10 | Invoice 2 cut-off total | `printedTotalSource: missing`; flag `SHIPMENT_TOTAL_MISSING`; never invent. |
| R11 | Duplicate | Audit row with `status=duplicate`; hash first, invoice key second; excluded from stats. |
| R12 | Input | Form upload, one file per submission. |
| R13 | Stats surface | One webhook: HTML, `?format=json`, `?format=csv`; no chart library. |
| R14 | Stretch set | Supplier quality + deterministic insights + CSV/API. Energy bill only if green. No correction workflow. |
| R15 | Repo shape | Additive `n8n/` folder; do not touch the existing app. |

### Open items

1. **`Booked at` on the samples.** The carrier is a logo/colour, not printed text. Default is null + `ISSUER_NOT_FOUND`. If the demo needs the column filled, add a small carrier map and mark it as an assumption.
2. **Default VAT rate.** 25% is the Excel convention and the transport default. Confirm that `VAT_RATE_ASSUMED` is acceptable in the demo.
3. **Flag language.** English with Swedish source terms (recommended). Confirm.
4. **Energy bill.** Live run or config-only. Decide after Slice 4.
5. **Correction UI.** Data Table edit is the demo; no form workflow. Confirm.

### Risks

| Risk | Mitigation |
|---|---|
| Academic Cloud credential cannot be created | Fall back to Anthropic via Gateway credits; the prompt/schema stay the same. |
| DeepSeek extraction misses `fromCity` or merges pallet lines | 2× upscale + left crop; evidence guard; fixture catches regressions. |
| Data Table `autoMapInputData` drops fields | Switch to `defineBelow`; C4 asserts every column. |
| Duplicate lookup returns no row and the IF does not fire | `alwaysOutputData` + explicit `id` check; H4 catches it. |
| Publish fails on missing params | `validate_workflow` first; `modelId` on Anthropic. |
| The Excel totals are mistaken for the 3-invoice acceptance | H6 is a separate aggregator test; the demo totals are in §0. |
| Time runs out | Slices 0–3 are the demo; 4–5 are optional. |

### Working agreement

- **You are the manager.** Plan before implementing. Questions are not requests.
- **One slice at a time.** Do not start Slice N+1 until Slice N's fixture and demo moment pass.
- **The LLM reads, the code judges.** No trust decision in the prompt.
- **Null plus flag, never a guess.**
- **Every delivery is e2e.** If it cannot be demoed, it is not done.
