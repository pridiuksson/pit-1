# Provider Registry

> **Purpose**: Human-readable reference of known healthcare providers (NPIs).
> The code in `src/lib/routing.ts` (`PROVIDER_REGISTRY`) is the enforcement engine.
> This document is the human-readable counterpart — keep them in sync.

---

## Active Providers

| NPI | Provider Name | Specialty | Notes |
|-----|--------------|-----------|-------|
| `1234567890` | Metro Health Clinic | General Practice | Dr. Sarah Chen — primary test fixture |
| `5566778899` | DiagLab Corp | Diagnostics / Lab | Lab work and blood panels |
| `3344556677` | HeartCare Associates | Cardiology | Specialist referrals |
| `9988776655` | Greenfield Medical | Primary Care | General practitioner / primary care referrer |
| `9876543210` | *(unassigned)* | — | Reserved for testing |
| `1122334455` | *(unassigned)* | — | Reserved for testing |

---

## How to Add a Provider

When adding a new provider, update **both** locations:

1. **This file** — add a row to the Active Providers table above
2. **`src/lib/routing.ts`** — add the NPI string to the `PROVIDER_REGISTRY` Set:

```typescript
export const PROVIDER_REGISTRY = new Set<string>([
  "1234567890",
  "5566778899",
  "3344556677",
  "9988776655",
  "9876543210",
  "1122334455",
  // Add new NPI here
]);
```

### Validation Rules for NPIs

- Must be a 10-digit string (standard NPI format)
- Must be unique (no duplicates in registry)
- Inactive providers should be marked, not removed (audit trail)

---

## How to Deactivate a Provider

Mark the row with `~~strikethrough~~` and add `INACTIVE` to the Notes column. Do NOT remove the NPI from the registry — existing invoices may reference it and need to remain valid.

---

## Test Coverage

| NPI | Covered By Fixture |
|-----|--------------------|
| `1234567890` | `tests/JSONs/healthcare_perfect.json` — routes to `auto_post` |
| `5566778899` | Not covered — needs fixture |
| `3344556677` | Not covered — needs fixture |
| `9988776655` | Not covered — needs fixture |
| `9876543210` | Not covered — needs fixture |
| `1122334455` | Not covered — needs fixture |
