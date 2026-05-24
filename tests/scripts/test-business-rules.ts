/**
 * Test script for applyRoutingRules() — pure deterministic business rule validation.
 * No LLM calls, runs instantly.
 *
 * Usage: npx tsx tests/scripts/test-business-rules.ts
 */

import {
  applyRoutingRules,
  ExtractionAndRoutingSchema,
} from "../../src/lib/routing";
import type { ExtractionAndRouting } from "../../src/lib/routing";

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

let passed = 0;
let failed = 0;

function assert(
  condition: boolean,
  label: string,
  details?: string,
): void {
  if (condition) {
    console.log(`  ✅ PASS: ${label}`);
    passed++;
  } else {
    console.log(`  ❌ FAIL: ${label}${details ? ` — ${details}` : ""}`);
    failed++;
  }
}

/** Base extraction object with all fields present and high confidence. */
function baseExtraction(
  overrides: Partial<ExtractionAndRouting> = {},
): ExtractionAndRouting {
  return ExtractionAndRoutingSchema.parse({
    customerName: "Acme Corp",
    customerNameConfidence: "high",
    referenceNumber: "INV-001",
    referenceNumberConfidence: "high",
    providerId: "1234567890",
    providerIdConfidence: "high",
    dateOfService: "2025-06-15",
    dateOfServiceConfidence: "high",
    totalAmount: 1500.0,
    totalAmountConfidence: "high",
    suspicious: false,
    suspicionReasons: [],
    ...overrides,
  });
}

// ---------------------------------------------------------------------------
// Test cases
// ---------------------------------------------------------------------------

console.log("Business rule validation tests\n");

// 1. Future date (2099-01-01) → expects BUSINESS_RULES reason
{
  const result = applyRoutingRules(baseExtraction({ dateOfService: "2099-01-01" }));
  const hasBiz = result.reasons.some((r) => r.startsWith("BUSINESS_RULES"));
  assert(hasBiz, "Future date (2099-01-01) triggers BUSINESS_RULES");
}

// 2. Ancient date (1990-01-01) → expects BUSINESS_RULES reason
{
  const result = applyRoutingRules(baseExtraction({ dateOfService: "1990-01-01" }));
  const hasBiz = result.reasons.some((r) => r.startsWith("BUSINESS_RULES"));
  assert(hasBiz, "Ancient date (1990-01-01) triggers BUSINESS_RULES");
}

// 3. Normal date (2025-06-15) → expects no BUSINESS_RULES reason
{
  const result = applyRoutingRules(baseExtraction({ dateOfService: "2025-06-15" }));
  const hasBiz = result.reasons.some((r) => r.startsWith("BUSINESS_RULES"));
  assert(!hasBiz, "Normal date (2025-06-15) does NOT trigger BUSINESS_RULES");
}

// 4. Negative amount (-100) → expects BUSINESS_RULES reason
{
  const result = applyRoutingRules(baseExtraction({ totalAmount: -100 }));
  const hasBiz = result.reasons.some((r) => r.startsWith("BUSINESS_RULES"));
  assert(hasBiz, "Negative amount (-100) triggers BUSINESS_RULES");
}

// 5. Zero amount (0) → expects BUSINESS_RULES reason
{
  const result = applyRoutingRules(baseExtraction({ totalAmount: 0 }));
  const hasBiz = result.reasons.some((r) => r.startsWith("BUSINESS_RULES"));
  assert(hasBiz, "Zero amount (0) triggers BUSINESS_RULES");
}

// 6. Normal amount (1500.00) → expects no BUSINESS_RULES reason
{
  const result = applyRoutingRules(baseExtraction({ totalAmount: 1500.0 }));
  const hasBiz = result.reasons.some((r) => r.startsWith("BUSINESS_RULES"));
  assert(!hasBiz, "Normal amount (1500.00) does NOT trigger BUSINESS_RULES");
}

// ---------------------------------------------------------------------------
// Summary
// ---------------------------------------------------------------------------

const total = passed + failed;
console.log(`\n${passed}/${total} tests passed`);

if (failed > 0) {
  process.exit(1);
}
