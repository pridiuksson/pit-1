# Eval Test Scenarios

> **Purpose**: Human-readable catalog of the 10 test scenarios used by the eval harness.
> The code in `lib/dataset.ts` (`GOLDEN_DATASET`) is the authoritative source. This document explains WHY each scenario exists.

---

## Design Principles

1. **Ground truth matches reality**: All expected values are calibrated against actual pipeline output via `--calibrate`
2. **Signal isolation**: Scenarios target specific routing signals (INCOMPLETE, BUSINESS_RULES) or combinations
3. **Reason accumulation**: Multi-signal scenarios verify that routing reasons fire independently
4. **Soft confidence**: LLM-assigned confidence is non-deterministic; most scenarios use `softConfidence: true`

## Known Limitation

The CraftMyPDF Easy template renders `company_name` as a styled header image. Any NPI text embedded in `company_name` is invisible to OCR, so **providerId is always null** for easy-template scenarios. The Complex template's `footer` override is similarly not rendered.

This means **no scenario currently achieves auto_post** — all route to `flag_for_review`. When `@score-invoice` gains the ability to extract NPIs (e.g., from image OCR or different template fields), the "would-be auto_post" scenarios should flip back.

---

## Scenario Catalog

### "Would-be Auto_Post" Scenarios (3)

These are clean invoices where everything is correct EXCEPT providerId is null (NPI invisible to OCR). If NPI extraction is fixed, these become auto_post scenarios.

#### 1. `pristine-healthcare-easy`
- **Template**: easy
- **What it tests**: Clean invoice with valid NPI in `company_name` — tests that all fields EXCEPT providerId extract correctly
- **NPI**: `1234567890` (Metro Health Clinic) embedded in company_name (invisible to OCR)
- **Expected**: `flag_for_review` with `INCOMPLETE: providerId is null`
- **Rendered total**: 557.89 (725 × 0.95 × 0.81 — Easy template applies 5% discount + 19% tax)

#### 2. `pristine-healthcare-complex`
- **Template**: complex
- **What it tests**: Complex layout — tests customerName, dateOfService, totalAmount extraction from a different template
- **NPI**: `3344556677` in footer override (footer not rendered by complex template)
- **Expected**: `flag_for_review` with `INCOMPLETE: providerId is null`
- **Note**: OCR truncates referenceNumber to `INV-CMPLX-202` (full: `INV-CMPLX-2024-0456`)
- **Rendered total**: 1205 (complex template has no discount/tax transforms)

#### 3. `pristine-healthcare-easy-2`
- **Template**: easy
- **What it tests**: Same as #1 with a different NPI — confirms consistent behavior across providers
- **NPI**: `5566778899` (DiagLab Corp) in company_name (invisible to OCR)
- **Expected**: `flag_for_review` with `INCOMPLETE: providerId is null`
- **Rendered total**: 557.89

---

### FLAG — Single-Signal Scenarios (4)

#### 4. `missing-provider`
- **Template**: easy (sample data, no NPI override)
- **What it tests**: INCOMPLETE signal when `providerId` is null
- **Expected**: `flag_for_review` with `INCOMPLETE: providerId is null`
- **Why**: The most common real-world case — generic invoices without NPIs

#### 5. `invalid-provider`
- **Template**: easy with NPI `9999999999` in company_name (invisible to OCR)
- **What it tests**: Currently tests INCOMPLETE (same as missing-provider) because NPIs in company_name are invisible. When NPI extraction is fixed, should flip to INVALID (9999999999 not in registry).
- **Expected**: `flag_for_review` with `INCOMPLETE: providerId is null`
- **Why**: Documents the gap between test intent and current reality. Future regression test for INVALID signal.

#### 6. `empty-invoice`
- **Template**: easy with all fields wiped
- **What it tests**: Multiple INCOMPLETE signals + BUSINESS_RULES for zero amount
- **Expected**: `flag_for_review` with 3× INCOMPLETE + `BUSINESS_RULES: totalAmount out of range`
- **Why**: Worst-case scenario — completely empty invoice should flag for all required fields and the zero amount

#### 7. `zero-amount`
- **Template**: easy with `gross_total: 0` and NPI in company_name
- **What it tests**: BUSINESS_RULES signal for `totalAmount <= 0` + INCOMPLETE for null providerId
- **Expected**: `flag_for_review` with `INCOMPLETE: providerId is null` + `BUSINESS_RULES: totalAmount out of range`
- **Why**: Zero-amount invoices are either errors or credits requiring manual handling

---

### FLAG — Multi-Signal Scenarios: INCOMPLETE + BUSINESS_RULES (3)

#### 8. `old-date`
- **Template**: easy with date `1904-05-08` and NPI in company_name
- **What it tests**: INCOMPLETE (null providerId) + BUSINESS_RULES (date > 10 years in the past)
- **Expected**: `flag_for_review` with both `INCOMPLETE: providerId is null` AND `BUSINESS_RULES: dateOfService out of range`
- **Why**: Validates that routing rules don't short-circuit — each signal contributes its own reason

#### 9. `future-date`
- **Template**: easy with date `2100-01-01` and NPI in company_name
- **What it tests**: INCOMPLETE (null providerId) + BUSINESS_RULES (date > 365 days in the future)
- **Expected**: `flag_for_review` with both `INCOMPLETE: providerId is null` AND `BUSINESS_RULES: dateOfService out of range`
- **Why**: Validates the date range check catches impossibly future-dated invoices

#### 10. `huge-amount`
- **Template**: easy with `gross_total: 2000000` and NPI in company_name
- **What it tests**: INCOMPLETE (null providerId) + BUSINESS_RULES (rendered total > $1M)
- **Expected**: `flag_for_review` with `INCOMPLETE: providerId is null` AND `BUSINESS_RULES: totalAmount out of range`
- **Rendered total**: 1,539,000 (2,000,000 × 0.95 × 0.81 — Easy template discount/tax)
- **Why**: Amounts over $1M are unusual for healthcare referrals — likely errors

---

## Removed Scenarios

| Scenario | Why Removed |
|----------|------------|
| `multi-missing-provider-old-date` | No PDF in `tests/PDFs/` — cannot generate new PDFs |
| `horrible-stress` | No PDF in `tests/PDFs/` — cannot generate new PDFs |

---

## Known Coverage Gaps

| Gap | Why Missing | Priority |
|-----|------------|----------|
| **auto_post scenario** | All NPIs invisible to OCR on available PDF templates | High — blocked on `@score-invoice` NPI extraction |
| **INVALID signal** | Same root cause as auto_post — can't extract NPIs to test registry check | High — blocked on `@score-invoice` NPI extraction |
| **SUSPICIOUS-only scenario** | LLM-judged, can't deterministically trigger | Medium |
| Boundary date tests (9.9 vs 10.1 years) | Need dynamic date computation | Low |
| Boundary amount tests ($999,999 vs $1,000,001) | Edge case, low business value | Low |

---

## How to Add a Scenario

1. **Define it here** — add to the catalog above with id, description, what it tests, expected outcome
2. **Add to dataset.ts** — add an entry to `GOLDEN_DATASET` with all fields populated
3. **Ensure PDF exists** in `tests/PDFs/` — generate or supply the PDF
4. **Run eval** — `npx tsx .claude/skills/eval/scripts/eval-run.ts --skip-gen`
5. **Calibrate** — `npx tsx .claude/skills/eval/scripts/eval-run.ts --skip-gen --calibrate`
6. **Verify** — check that the actual outcome matches expected; adjust ground truth if needed
7. **Commit the PDF** — the PDF in `tests/PDFs/` should be committed for stability
