/**
 * Field comparison functions for eval harness.
 *
 * Each field type has a matching strategy appropriate to its domain:
 * - customerName:    normalized contains (fuzzy — handles "Osiris Pte Ltd" vs "Osiris Pte. Ltd")
 * - referenceNumber: normalized exact (partial ref number is a billing error)
 * - providerId:      exact string match (NPI must be exact)
 * - dateOfService:   parsed date comparison (handles format variations)
 * - totalAmount:     numeric with ±1.0 tolerance (handles "$4,750.00" vs 4750)
 */
import type { FieldName, ConfidenceLevel } from "./types";

// ---------------------------------------------------------------------------
// Text normalization
// ---------------------------------------------------------------------------

export function normalizeText(value: string): string {
  return value
    .toLowerCase()
    .trim()
    .replace(/\s+/g, " ")
    .replace(/[.,;:!?"']/g, "");
}

// ---------------------------------------------------------------------------
// Field matchers
// ---------------------------------------------------------------------------

export function matchField(
  field: FieldName,
  expected: string | number | null,
  actual: string | number | null,
): boolean {
  // Both null → match
  if (expected === null && actual === null) return true;
  // One null, other not → no match
  if (expected === null || actual === null) return false;

  switch (field) {
    case "customerName":
      return matchCustomerName(String(expected), String(actual));

    case "referenceNumber":
      return matchReferenceNumber(String(expected), String(actual));

    case "providerId":
      return matchProviderId(String(expected), String(actual));

    case "dateOfService":
      return matchDate(String(expected), String(actual));

    case "totalAmount":
      return matchAmount(expected, actual);

    default:
      return false;
  }
}

/**
 * Customer name: normalized contains check in both directions.
 * Handles: "Osiris Pte Ltd" vs "osiris pte ltd", "Metro Health" vs "Metro Health Clinic"
 */
function matchCustomerName(expected: string, actual: string): boolean {
  const normExpected = normalizeText(expected);
  const normActual = normalizeText(actual);
  return (
    normExpected.includes(normActual) || normActual.includes(normExpected)
  );
}

/**
 * Reference number: normalized exact match.
 * A partial reference number is a billing error — must be exact.
 */
function matchReferenceNumber(expected: string, actual: string): boolean {
  return normalizeText(expected) === normalizeText(actual);
}

/**
 * Provider ID (NPI): exact string match.
 * NPIs must match exactly — no fuzzy matching for identifiers.
 */
function matchProviderId(expected: string, actual: string): boolean {
  return expected.trim() === actual.trim();
}

/**
 * Date: parse both and compare YYYY-MM-DD.
 * Handles format variations: "2024-06-15" vs "06/15/2024" vs "June 15, 2024"
 */
function matchDate(expected: string, actual: string): boolean {
  const expectedDate = normalizeDate(expected);
  const actualDate = normalizeDate(actual);
  return expectedDate === actualDate;
}

/**
 * Amount: numeric comparison with ±1.0 tolerance.
 * Handles: "$4,750.00" vs 4750, "725.00" vs 725
 */
function matchAmount(
  expected: string | number,
  actual: string | number,
): boolean {
  const expectedNum = parseAmount(expected);
  const actualNum = parseAmount(actual);
  if (isNaN(expectedNum) || isNaN(actualNum)) return false;
  return Math.abs(expectedNum - actualNum) <= 1.0;
}

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

function normalizeDate(dateStr: string): string {
  const parsed = new Date(dateStr);
  if (isNaN(parsed.getTime())) return dateStr; // can't parse — return as-is
  return parsed.toISOString().substring(0, 10);
}

function parseAmount(value: string | number): number {
  return Number(String(value).replace(/[^0-9.\-]/g, ""));
}

// ---------------------------------------------------------------------------
// Confidence matcher
// ---------------------------------------------------------------------------

export function matchConfidence(
  expected: ConfidenceLevel | undefined,
  actual: ConfidenceLevel,
): boolean {
  // No expectation → always matches
  if (expected === undefined) return true;
  return expected === actual;
}

// ---------------------------------------------------------------------------
// Reason matcher (substring)
// ---------------------------------------------------------------------------

export function matchReason(
  expectedSubstring: string,
  actualReasons: string[],
): boolean {
  return actualReasons.some((r) => r.includes(expectedSubstring));
}
