---
name: score-invoice
description: "Score and route invoice PDFs through the full extraction + confidence + routing pipeline. Processes single invoices or entire directories. Outputs routing decision (auto_post / flag_for_review) with per-field confidence and reason codes."
allowed-tools:
  - Bash
  - Read
  - Grep
  - Glob
  - Agent
argument-hint: "<pdf-path-or-directory> [--json] [--summary]"
---

# Score Invoice

Process invoice PDFs through the full pipeline: GLM-OCR extraction → LLM field extraction with confidence → deterministic business rule validation → routing decision.

## What This Skill Does

Given a PDF invoice (or directory of PDFs), the skill:
1. **Extracts** text via GLM-OCR (`lib/extraction.ts`)
2. **Parses** billing fields via LLM with per-field confidence (`lib/routing.ts`)
3. **Validates** against business rules and provider registry (deterministic code)
4. **Routes** to either `auto_post` (safe for automated processing) or `flag_for_review` (needs human attention)

## Architecture Reference

```
PDF file
   │
   ▼
GLM-OCR API ────→ GlmOcrResponse { md_results, layout_details, data_info }
   │
   ▼
glm-5-turbo (structured output) ────→ ExtractionAndRouting { fields + confidence + suspicious }
   │
   ▼
applyRoutingRules() (deterministic) ────→ { action, reasons, fields, perFieldConfidence }
   │
   ├─ reasons.length === 0 → ✅ auto_post
   └─ reasons.length > 0  → ⚠️ flag_for_review
```

## Skill Structure

```
.claude/skills/score-invoice/
├── SKILL.md              ← You are here. Instructions for the agent.
├── assets/
│   ├── business_rules.md ← Human-readable validation rules contract
│   └── provider_registry.md ← Known NPIs + add/deactivate instructions
├── lib/                  ← Self-contained implementation (no imports from src/lib/)
│   ├── schemas.ts        ← GlmOcrResponseSchema + types
│   ├── extraction.ts     ← extractFromPdf() — GLM-OCR API call
│   └── routing.ts        ← Full pipeline: LLM extraction + deterministic rules + provider registry
└── scripts/
    └── score-invoice.ts  ← CLI: PDF → OCR → extract → score → route
```

**All code is self-contained** — no imports from `src/lib/`. The skill owns its full implementation:

| File | What It Does |
|------|-------------|
| `lib/schemas.ts` | `GlmOcrResponseSchema` — validates GLM-OCR response shape |
| `lib/extraction.ts` | `extractFromPdf()` — sends PDF buffer to GLM-OCR API |
| `lib/routing.ts` | `routeInvoice()` — LLM extraction + `applyRoutingRules()` + `PROVIDER_REGISTRY` |
| `scripts/score-invoice.ts` | CLI — orchestrates the full pipeline |

**Asset files** (human-readable rule documentation):
- `assets/business_rules.md` — All validation rules and their rationale
- `assets/provider_registry.md` — Known NPIs and provider info

## Process

### Step 1: Parse Request

From `$ARGUMENTS`, determine:
- **Target**: a specific PDF path (e.g., `"tests/PDFs/easy_invoice.pdf"`) or a directory (e.g., `"tests/PDFs/"`)
- **Flags**: `--json` (machine output for eval), `--summary` (condensed output)

If the user says "process invoice X.pdf" or "score X.pdf", the target is that PDF.
If the user says "process all invoices in tests/PDFs/", the target is the directory.

### Step 2: Validate Prerequisites

1. **API key**: Check `GLM_API_KEY` is set:
   ```bash
   grep -q 'GLM_API_KEY=' .env.local && echo "OK" || echo "MISSING"
   ```

2. **Target exists**: Confirm the PDF file or directory exists:
   ```bash
   test -f "<target>" && echo "FILE" || (test -d "<target>" && echo "DIR" || echo "NOT_FOUND")
   ```

3. **Script exists**: Confirm the scoring script is present:
   ```bash
   test -f .claude/skills/score-invoice/scripts/score-invoice.ts && echo "OK"
   ```

### Step 3: Run the Scoring Script

```bash
source .env.local; export GLM_API_KEY; npx tsx .claude/skills/score-invoice/scripts/score-invoice.ts "<target>" [<flags>]
```

**Set `cd` to `"Pit 1"`** when calling the terminal tool.

**Flags**:
- Default (no flags): Human-readable full output with per-field confidence indicators
- `--json`: Machine-readable JSON (for eval harness or programmatic consumption)
- `--summary`: One-line per invoice with action + reasons

**Timeout**: Per-invoice processing takes ~10-30s (GLM-OCR + LLM routing). For a directory of N PDFs, set `timeout_ms` to at least `N * 60000`.

### Step 4: Interpret and Present Results

The script outputs:
- **Action**: `auto_post` (✅) or `flag_for_review` (⚠️)
- **Reasons**: Why the invoice was flagged (if any). Signal types:
  - `INCOMPLETE:` — required field is null
  - `LOW CONFIDENCE:` — field extracted with low confidence
  - `SUSPICIOUS:` — LLM flagged document as suspicious
  - `BUSINESS_RULES:` — date/amount out of valid range
  - `INVALID:` — providerId not in registry
  - `PIPELINE_ERROR:` — extraction or routing failed
- **Extracted fields**: `customerName`, `referenceNumber`, `providerId`, `dateOfService`, `totalAmount`
- **Per-field confidence**: 🟢 high / 🟡 medium / 🔴 low

Present the results clearly to the user. If processing multiple invoices, include the summary table.

### Step 5: Contextual Explanation (Optional)

If the user asks "why was this flagged?", read the business rules:
```
Read .claude/skills/score-invoice/assets/business_rules.md
```

Explain which rule triggered and why, referencing the specific section from the business rules doc.

If the user asks about a specific provider, read the registry:
```
Read .claude/skills/score-invoice/assets/provider_registry.md
```

## Usage Examples

| User Says | What You Do |
|-----------|------------|
| "process the invoice easy_invoice.pdf" | `npx tsx .claude/skills/score-invoice/scripts/score-invoice.ts "tests/PDFs/easy_invoice.pdf"` |
| "score all invoices in tests/PDFs/" | `npx tsx .claude/skills/score-invoice/scripts/score-invoice.ts tests/PDFs/` |
| "is easy invoice.pdf safe to auto-post?" | Run scoring script, report `action` and `reasons` |
| "why was horrible_invoice.pdf flagged?" | Run scoring, then explain each reason with business_rules.md reference |
| "process all PDFs and give me JSON" | `npx tsx .claude/skills/score-invoice/scripts/score-invoice.ts tests/PDFs/ --json` |
| "quick check all invoices" | `npx tsx .claude/skills/score-invoice/scripts/score-invoice.ts tests/PDFs/ --summary` |

## Modifying the Rules

If the user says "add a new business rule" or "add a provider":

1. **Read the asset files** to understand current state
2. **Update the asset markdown** — document the new rule or provider
3. **Update the skill's code** in `lib/routing.ts`:
   - New rule → add check in `applyRoutingRules()`
   - New provider → add NPI to `PROVIDER_REGISTRY` Set
4. **Re-run scoring** to verify the change works
5. **Sync both** — the markdown and the code must agree

## For Eval Harness Consumers

When the eval skill calls this skill, use `--json` for machine-readable output:

```bash
source .env.local; export GLM_API_KEY; npx tsx .claude/skills/score-invoice/scripts/score-invoice.ts "<pdf-path>" --json
```

The JSON output schema (single file):
```json
{
  "file": "easy_invoice.pdf",
  "action": "auto_post | flag_for_review",
  "reasons": ["INCOMPLETE: providerId is null", "LOW CONFIDENCE: providerId"],
  "fields": { "customerName": "...", "referenceNumber": "...", "providerId": null, "dateOfService": "...", "totalAmount": 1234.56 },
  "perFieldConfidence": { "customerName": "high", "referenceNumber": "high", "providerId": "low", "dateOfService": "high", "totalAmount": "high" }
}
```

## Gotchas

1. **GLM_API_KEY required** — Both GLM-OCR and the routing LLM (glm-5-turbo) use the same key. Without it, the pipeline cannot run.
2. **Non-deterministic LLM** — The `suspicious` signal and field extraction confidence are LLM-judged. Same PDF may produce slightly different results across runs. The deterministic signals (INCOMPLETE, BUSINESS_RULES, INVALID) are stable.
3. **Always fresh OCR** — Every run calls GLM-OCR for a fresh extraction. No caching, no stale data.
4. **Exit code**: 0 = all auto_post, 1 = any flag_for_review, 2 = fatal error.
5. **File naming**: PDFs with spaces in names must be quoted in the command.
