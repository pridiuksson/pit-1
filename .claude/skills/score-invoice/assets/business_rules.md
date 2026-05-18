# Business Rules for Invoice Processing

> **Purpose**: Human-readable contract for invoice validation rules.
> The code in `src/lib/routing.ts` (`applyRoutingRules`) is the enforcement engine.
> This document describes WHAT is checked and WHY — for human review and skill reference.

---

## Required Fields (INCOMPLETE signal)

If any of these fields is `null` after LLM extraction, the invoice is flagged for review.

| Field | Description | Why Required |
|-------|-------------|-------------|
| `customerName` | Name of the customer or bill-to entity | Cannot post to ERP without knowing who to bill |
| `referenceNumber` | Invoice or reference number | Unique identifier for financial records |
| `providerId` | Healthcare provider ID (NPI) | Core to HealthyCo's referral processing use case |

**Rule**: If any required field is `null` → `INCOMPLETE: <field> is null`

---

## Confidence Thresholds (LOW CONFIDENCE signal)

The LLM reports per-field confidence as `high`, `medium`, or `low`.

| Level | Meaning | Routing Impact |
|-------|---------|---------------|
| `high` | Clear text, unambiguous extraction | No issue |
| `medium` | Text present but potentially ambiguous | No issue |
| `low` | Field missing, garbled, or uncertain | Triggers flag |

**Rule**: If any field has confidence `"low"` → `LOW CONFIDENCE: <field names>`

---

## Suspicious Document Detection (SUSPICIOUS signal)

The LLM uses its own judgment to flag documents. It marks `suspicious: true` when:

- Date looks wrong (far future, very old, or malformed)
- Amount is unusual (zero, negative, or very large)
- Document does not look like an invoice
- Text looks garbled or corrupted

The LLM also provides `suspicionReasons` as an array of strings explaining why.

**Rule**: If `suspicious: true` → `SUSPICIOUS: <reasons joined by semicolons>`

> **Note**: This is the only non-deterministic signal. Same document, different run, may get different `suspicious` verdict. That's acceptable — it's a judgment call, and the other three signals are fully deterministic.

---

## Date Validation (BUSINESS_RULES signal)

Deterministic date range check on `dateOfService`.

| Condition | Rule |
|-----------|------|
| Unparsable date | `dateOfService` cannot be parsed by `new Date()` → flag |
| Too far in the future | > 365 days from today → flag |
| Too far in the past | > 10 years (3650 days) from today → flag |

**Rule**: If date fails validation → `BUSINESS_RULES: dateOfService out of range (<value>)`

**Rationale**: Invoices dated decades in the past are likely OCR errors or stale documents. Future-dated invoices beyond a year are suspicious.

---

## Amount Validation (BUSINESS_RULES signal)

Deterministic amount range check on `totalAmount`.

| Condition | Rule |
|-----------|------|
| Non-positive | `totalAmount <= 0` → flag |
| Exceeds maximum | `totalAmount > 1,000,000` → flag |

Amounts are normalized by stripping all non-numeric characters except `.` and `-`.

**Rule**: If amount fails validation → `BUSINESS_RULES: totalAmount out of range (<value>)`

**Rationale**: Zero or negative invoices are either errors or credits (which need manual handling). Amounts over $1M are unusual for healthcare referrals.

---

## Provider Registry Validation (INVALID signal)

The `providerId` is checked against a known registry of valid NPIs.

| Condition | Rule |
|-----------|------|
| Not in registry | `providerId` is non-null but not found in `PROVIDER_REGISTRY` → flag |
| Null providerId | Handled by INCOMPLETE signal (required field) |
| Valid providerId | Found in registry → no issue |

**Rule**: If provider not in registry → `INVALID: providerId <value> not in registry`

See `provider_registry.md` for the full list of known providers.

---

## NPI Regex Fallback (Post-Processing)

After the LLM extraction, if `providerId` is `null`, the pipeline performs a regex scan of the OCR markdown text looking for common NPI patterns.

### Patterns Searched

| Pattern | Example |
|---------|----------|
| `NPI: <10-digit number>` | `NPI: 1234567890` |
| `Provider NPI: <10-digit number>` | `Provider NPI: 1234567890` |
| `Provider ID: <10-digit number>` | `Provider ID: 1234567890` |
| `National Provider Identifier: <10-digit number>` | `National Provider Identifier: 1234567890` |

### Confidence Assignment

When the regex fallback finds an NPI the LLM missed, `providerIdConfidence` is set to `"medium"` (not `"high"`) because the LLM didn't independently confirm it. This means:

- It **won't** trigger `LOW CONFIDENCE` (which requires `"low"`)
- It **will** be validated against the provider registry (`INVALID` signal if not found)
- It **will** satisfy the `INCOMPLETE` check (non-null = present)

### Why This Exists

LLMs sometimes miss structured identifiers embedded in free-text fields like company names, footers, or letterheads. The regex fallback is a deterministic safety net. It runs **after** the LLM, only when the LLM returns `null` for `providerId`.

### Interaction with Other Signals

| Scenario | Result |
|----------|--------|
| Regex finds an NPI | No `INCOMPLETE: providerId` signal |
| Regex NPI is **not** in registry | `INVALID: providerId <value> not in registry` |
| Regex NPI **is** in registry | No signal (clean extraction) |

---

## Routing Decision

After all signals are evaluated:

| Condition | Action |
|-----------|--------|
| **Zero reasons** | `auto_post` — safe for automated ERP processing |
| **Any reason present** | `flag_for_review` — requires human expert attention |

### Priority of Signals

All signals are equal — a single reason from any signal triggers `flag_for_review`. There is no hierarchy. This is intentional: a missing required field is as blocking as a suspicious document.

---

## How to Add a New Rule

1. **Document it here** — add a new section with conditions, flag text, and rationale
2. **Implement it in code** — add the check to `applyRoutingRules()` in `src/lib/routing.ts`
3. **Add test cases** — add fixtures in `tests/scripts/test-business-rules.ts`
4. **Update eval ground truth** — if the rule changes expected routing outcomes

### Candidate Rules (Not Yet Implemented)

| Rule | Rationale | Complexity |
|------|-----------|------------|
| `referenceNumber` label detection | Flag if value matches label patterns (`"Invoice No"`, `"Invoice #"`, `"N/A"`) | Low |
| `customerName` format sanity | Flag if matches email pattern or is < 2 characters | Low |
| Round-number anomaly | Flag if `totalAmount > $10,000` and is a round number (no cents) | Low |
