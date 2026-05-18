---
name: generate-pdf
description: "Generate invoice PDFs via CraftMyPDF API from natural language or structured prompts. Saves to tests/PDFs/. Used by humans for quick invoices and by @eval for stress-test generation."
allowed-tools:
  - Bash
  - Read
  - Write
  - Edit
argument-hint: "<natural-language description of the invoice to generate>"
---

# Generate PDF — Invoice Generation via CraftMyPDF

Generate invoice PDFs and save them to `tests/PDFs/`.

## Architecture

```
.claude/skills/generate-pdf/
├── SKILL.md              ← You are here. Instructions for mapping prompts → API calls.
├── scripts/
│   ├── generate.ts       ← CLI executor. Takes --template, --data, --output. Calls CraftMyPDF API, downloads PDF.
│   └── templates.ts      ← Template registry. IDs, field schemas, sample data per template.
```

The script is a **dumb executor** — it does zero interpretation. YOU (the agent) do all the interpretation by reading this file, choosing a template, and constructing the JSON data.

## Templates

| Key | ID | Layout | Good For |
|-----|----|--------|----------|
| `easy` | `27c77b235f2b4ee2` | Sender, client, line items, discount %, tax %, gross total | Clean straightforward invoices |
| `complex` | `a1577b235f240492` | Sender, bill-to, line items, footer, logo, balance, currency symbol | Professional invoices with branding |
| `horrible` | `f7377b235f252398` | Nested project groups with managers, sub-items, client object | Stress-testing OCR/extraction. **Renders JS errors for missing fields** — that's intentional. |

## How to Use

### Step 1: Parse the Prompt

From the user's request, determine:
1. **Template**: Which template key to use (easy, complex, horrible)
2. **Data overrides**: What fields to change from the sample defaults
3. **Output filename**: What to name the file (or auto-generate)

### Step 2: Choose the Template

Default to `easy` unless the prompt implies:
- "professional" / "branded" / "logo" → `complex`
- "stress test" / "horrible" / "messy" / "broken" / "complex nested" → `horrible`
- Explicit template mention → use that

### Step 3: Construct the Data JSON

Read the field schemas below for the chosen template. Start from the sample data in `scripts/templates.ts` and override only what the prompt specifies.

**CRITICAL**: Use the correct field names from the schemas below — NOT the pipeline extraction field names. These are template-specific mustache variables.

### Step 4: Run the Script

```bash
npx tsx .claude/skills/generate-pdf/scripts/generate.ts \
  --template=<key> \
  --data='<your JSON string>' \
  --output=<filename.pdf>
```

Set `cd` to the project root (`"Pit 1"`). Set `timeout_ms` to 30000 (30 seconds — API can be slow).

**For complex data (especially the horrible template), use --data-file instead:**
1. Write the JSON data to a temp file
2. Pass `--data-file=<path>`

### Step 5: Report

Report: template used, output path, file size, and a brief summary of what was generated.

---

## Template Field Schemas

### Easy Invoice (`easy`)

```
invoice_number: string     — e.g. "INV-2024-001"
date: string               — YYYY-MM-DD
due_date: string           — YYYY-MM-DD
currency: string           — "USD", "EUR", "GBP", etc.
discount: number           — Discount percentage (e.g. 5)
tax: number                — Tax percentage (e.g. 19)
company_name: string       — Sender company
email: string              — Sender email
client: string             — Client / bill-to name
client_address: string     — Client address line 1
client_address2: string    — Client address line 2
client_address3: string    — Client postcode/city
items: array               — [{ description, quantity, unit_price, total }]
gross_total: number        — Final total after discount + tax
```

### Complex Invoice (`complex`)

```
company_name: string       — Sender company
company_address: string    — Sender address
company_email: string      — Sender email
bill_to: string            — Bill-to entity
bill_to_address: string    — Bill-to address
invoice_no: string         — Invoice number
invoice_date: string       — YYYY-MM-DD
invoice_due_date: string   — YYYY-MM-DD
footer: string             — Footer text
balance: string            — Balance / credit (string, e.g. "0")
logo: string               — Logo URL or "" for none
currency: string           — Currency SYMBOL ("$", "€", "£")
items: array               — [{ description, qty, unitprice }]
```

### Horrible Invoice (`horrible`)

```
invoice_number: string
date: string               — YYYY-MM-DD
currency: string           — "USD", "EUR", etc.
total_amount: number
client: object             — { company_name, postcode, country }
items: array               — [{ project, project_manager, sub_total_amount, item_lines: [{ name, man_hour, unit, unit_price, item_total }] }]
gross_total: number
```

---

## Translating Natural Language → Data

The key skill is mapping user intent to template data. Here are worked examples:

### "Generate a very complex invoice for 20,000 EUR and no provider"

→ Template: `easy` (complexity refers to amount, not template type)
→ Data overrides: `{"currency":"EUR","gross_total":20000,"company_name":"","email":"","client":"","items":[{"description":"Professional consulting services","quantity":1,"unit_price":20000,"total":20000}]}`

Actually, "no provider" means empty sender info:
```bash
npx tsx .claude/skills/generate-pdf/scripts/generate.ts \
  --template=easy \
  --data='{"currency":"EUR","gross_total":20000,"company_name":"","email":"","items":[{"description":"Professional consulting services","quantity":1,"unit_price":20000,"total":20000}]}' \
  --output=complex_20000_eur_no_provider.pdf
```

### "Generate an invoice dated 1904-05-08 with otherwise pristine data"

→ Template: `easy` (pristine = clean layout)
→ Data overrides: `{"date":"1904-05-08","due_date":"1904-06-08"}`
```bash
npx tsx .claude/skills/generate-pdf/scripts/generate.ts \
  --template=easy \
  --data='{"date":"1904-05-08","due_date":"1904-06-08"}' \
  --output=invoice_1904.pdf
```

### "Stress test with broken data"

→ Template: `horrible` (renders JS errors — perfect for stress testing)
→ Use default sample data (the template already breaks with it)
```bash
npx tsx .claude/skills/generate-pdf/scripts/generate.ts \
  --template=horrible \
  --output=stress_test.pdf
```

### "Generate an invoice with no amount, no date, no client info"

→ Template: `easy`
→ Data overrides: wipe all identifying fields
```bash
npx tsx .claude/skills/generate-pdf/scripts/generate.ts \
  --template=easy \
  --data='{"invoice_number":"","date":"","due_date":"","company_name":"","email":"","client":"","client_address":"","client_address2":"","client_address3":"","items":[],"gross_total":0}' \
  --output=empty_invoice.pdf
```

### "Complex invoice with everything filled out properly"

→ Template: `complex`
→ Use sample data (already pristine)
```bash
npx tsx .claude/skills/generate-pdf/scripts/generate.ts \
  --template=complex \
  --output=pristine_complex.pdf
```

---

## For the Eval Skill

When called by `@eval`, the invoker will pass structured args. Follow the same process:
1. Parse the eval request for template key + data
2. Write a data file if the JSON is complex (horrible template)
3. Run the script
4. Return the output path

The eval skill needs deterministic output paths for comparison. Use `--output` with a fixed name pattern like `eval_<template>_<scenario>.pdf`.

### Embedding Provider IDs for Eval

None of the CraftMyPDF templates have a dedicated `providerId` / NPI field. The routing pipeline (`src/lib/routing.ts`) treats `providerId` as a required field — if it's null, the invoice is flagged for review. For eval scenarios that test `providerId` extraction, **embed the NPI in a free-text field**:

| Template | Where to embed | Example |
|----------|---------------|--------|
| `easy` | `company_name` or `email` | `{"company_name": "HealthyCo Medical Group\nNPI: 1234567890"}` |
| `complex` | `company_name`, `company_address`, or `footer` | `{"footer": "Provider NPI: 1234567890"}` |
| `horrible` | `client.company_name` | `{"client": {"company_name": "Osiris Pte Ltd\nNPI: 1234567890"}}` |

The valid NPIs for the routing registry are defined in `src/lib/routing.ts` (`PROVIDER_REGISTRY`): `1234567890`, `5566778899`, `3344556677`, `9988776655`, `9876543210`, `1122334455`. Use one of these for scenarios that should pass validation, or an arbitrary value for scenarios testing the "INVALID providerId" rule.

---

## Troubleshooting

| Problem | Cause | Fix |
|---------|-------|-----|
| `CRAFTMYPDF env var not set` | Missing `.env.local` or key | Check `.env.local` has `CRAFTMYPDF=...` |
| API returns non-200 | Bad template ID or malformed data | Check template ID, validate JSON in `--dry-run` |
| PDF renders "undefined" for fields | Wrong field names (using extraction schema names instead of template mustache vars) | Check field names against the schemas above |
| Shell quoting breaks `--data` | Complex nested JSON with quotes | Use `--data-file` instead |
| `horrible` template shows JS errors | Missing nested fields | Expected behavior — that's the stress test |
| Script not found | Wrong working directory | Ensure `cd` is set to `"Pit 1"` |

---

## Other Script Flags

```bash
# List all templates
npx tsx .claude/skills/generate-pdf/scripts/generate.ts --list

# Dry run (print data, don't call API)
npx tsx .claude/skills/generate-pdf/scripts/generate.ts --template=easy --dry-run

# Use sample data only (no overrides)
npx tsx .claude/skills/generate-pdf/scripts/generate.ts --template=easy --sample
```
