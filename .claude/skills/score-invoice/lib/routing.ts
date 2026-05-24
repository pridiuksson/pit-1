/**
 * Invoice routing — LLM field extraction + deterministic business rule validation.
 *
 * Self-contained — no imports from src/lib/.
 * The authoritative implementation of the scoring/routing pipeline.
 *
 * Pipeline: OCR markdown → LLM extraction (glm-5-turbo) → deterministic rules → routing decision
 */
import { createOpenAICompatible } from "@ai-sdk/openai-compatible";
import { generateText } from "ai";
import { z } from "zod";
import type { GlmOcrResponse } from "./schemas";
import { resolveNpiVision } from "./extraction";

// ---------------------------------------------------------------------------
// LLM provider — Zhipu AI OpenAI-compatible endpoint
// Lazy init so env vars can be loaded before the client is created.
// ---------------------------------------------------------------------------

let _zhipu: ReturnType<typeof createOpenAICompatible> | null = null;

function getZhipu() {
  if (!_zhipu) {
    _zhipu = createOpenAICompatible({
      name: "GLM-5",
      baseURL: "https://api.z.ai/api/coding/paas/v4",
      apiKey: process.env.GLM_API_KEY,
    });
  }
  return _zhipu;
}

// ---------------------------------------------------------------------------
// Extraction + routing schema (LLM output)
// GLM-5-turbo returns confidence as suffixed fields (e.g. customerNameConfidence)
// rather than nested objects. Schema matches the model's natural output.
// ---------------------------------------------------------------------------

const ConfidenceLevel = z.enum(["high", "medium", "low"]);

export const ExtractionAndRoutingSchema = z.object({
  customerName: z.union([z.string(), z.null()]),
  customerNameConfidence: ConfidenceLevel,
  referenceNumber: z.union([z.string(), z.null()]),
  referenceNumberConfidence: ConfidenceLevel,
  providerId: z.union([z.string(), z.null()]),
  providerIdConfidence: ConfidenceLevel,
  dateOfService: z.union([z.string(), z.null()]),
  dateOfServiceConfidence: ConfidenceLevel,
  totalAmount: z.union([z.string(), z.number(), z.null()]),
  totalAmountConfidence: ConfidenceLevel,
  suspicious: z.boolean(),
  suspicionReasons: z.array(z.string()).default([]),
});

export type ExtractionAndRouting = z.infer<typeof ExtractionAndRoutingSchema>;

// ---------------------------------------------------------------------------
// Provider registry — known NPIs for validation (F1.2)
// See assets/provider_registry.md for the human-readable version.
// ---------------------------------------------------------------------------

export const PROVIDER_REGISTRY = new Set<string>([
  "1234567890", // Metro Health Clinic (Dr. Sarah Chen)
  "5566778899", // DiagLab Corp — diagnostics / lab
  "3344556677", // HeartCare Associates — cardiology
  "9988776655", // Greenfield Medical — primary care
  "9876543210", // (reserved for testing)
  "1122334455", // (reserved for testing)
]);

// ---------------------------------------------------------------------------
// Routing decision
// ---------------------------------------------------------------------------

export interface RoutingDecision {
  action: "auto_post" | "flag_for_review";
  reasons: string[];
  fields: {
    customerName: string | null;
    referenceNumber: string | null;
    providerId: string | null;
    dateOfService: string | null;
    totalAmount: number | null;
  };
  perFieldConfidence: Record<string, "high" | "medium" | "low">;
}

// ---------------------------------------------------------------------------
// Pure deterministic routing rules (no LLM call, no network)
//
// Signals:
//   INCOMPLETE      — required field is null
//   LOW CONFIDENCE  — any field has confidence "low"
//   SUSPICIOUS      — LLM flagged the document
//   BUSINESS_RULES  — date/amount out of valid range
//   INVALID         — providerId not in registry
// ---------------------------------------------------------------------------

export function applyRoutingRules(extraction: ExtractionAndRouting): {
  reasons: string[];
  fields: RoutingDecision["fields"];
  perFieldConfidence: RoutingDecision["perFieldConfidence"];
} {
  const reasons: string[] = [];

  const fieldNames = [
    "customerName",
    "referenceNumber",
    "providerId",
    "dateOfService",
    "totalAmount",
  ] as const;

  // INCOMPLETE: any required field is null
  const requiredFields = [
    "customerName",
    "referenceNumber",
    "providerId",
  ] as const;

  for (const field of requiredFields) {
    if (extraction[field] === null) {
      reasons.push(`INCOMPLETE: ${field} is null`);
    }
  }

  // LOW CONFIDENCE: any field has confidence "low"
  const lowConfidenceFields = fieldNames.filter(
    (f) => extraction[`${f}Confidence`] === "low",
  );
  if (lowConfidenceFields.length > 0) {
    reasons.push(`LOW CONFIDENCE: ${lowConfidenceFields.join(", ")}`);
  }

  // SUSPICIOUS: LLM flagged the document
  if (extraction.suspicious) {
    reasons.push(`SUSPICIOUS: ${extraction.suspicionReasons.join("; ")}`);
  }

  // BUSINESS_RULES: deterministic date and amount validation
  const dateOfService = extraction.dateOfService;
  if (dateOfService !== null) {
    const parsed = new Date(dateOfService);
    const now = new Date();
    if (isNaN(parsed.getTime())) {
      reasons.push(
        `BUSINESS_RULES: dateOfService out of range (${dateOfService})`,
      );
    } else {
      const msInDay = 86_400_000;
      const daysInFuture = (parsed.getTime() - now.getTime()) / msInDay;
      const daysInPast = (now.getTime() - parsed.getTime()) / msInDay;
      if (daysInFuture > 365 || daysInPast > 365 * 10) {
        reasons.push(
          `BUSINESS_RULES: dateOfService out of range (${dateOfService})`,
        );
      }
    }
  }

  const totalAmount =
    extraction.totalAmount === null
      ? null
      : Number(String(extraction.totalAmount).replace(/[^0-9.\-]/g, ""));
  if (totalAmount !== null) {
    if (totalAmount <= 0 || totalAmount > 1_000_000) {
      reasons.push(`BUSINESS_RULES: totalAmount out of range (${totalAmount})`);
    }
  }

  // INVALID: providerId is non-null but not in registry
  if (
    extraction.providerId !== null &&
    !PROVIDER_REGISTRY.has(extraction.providerId)
  ) {
    reasons.push(
      `INVALID: providerId ${extraction.providerId} not in registry`,
    );
  }

  // Build fields and confidence map
  const fields: RoutingDecision["fields"] = {
    customerName: extraction.customerName,
    referenceNumber: extraction.referenceNumber,
    providerId: extraction.providerId,
    dateOfService: extraction.dateOfService,
    totalAmount,
  };

  const perFieldConfidence: RoutingDecision["perFieldConfidence"] = {};
  for (const f of fieldNames) {
    perFieldConfidence[f] = extraction[`${f}Confidence`];
  }

  return { reasons, fields, perFieldConfidence };
}

// ---------------------------------------------------------------------------
// LLM extraction prompt
// ---------------------------------------------------------------------------

const EXTRACTION_PROMPT = `You are given OCR output from a document scanning system.
Extract the following billing fields from the text:
- customerName: the name of the customer or bill-to entity
- referenceNumber: the invoice number or reference number
- providerId: a healthcare provider ID (NPI or similar) — only present on healthcare referral documents. Look for it in these locations:
  * Explicitly labeled lines: "NPI:", "Provider NPI:", "National Provider Identifier"
  * 10-digit numbers near "Provider", "Referring Provider", or the company/practice name
  * Footer or letterhead text containing NPI patterns
- dateOfService: the invoice or service date
- totalAmount: the FINAL total amount billed after all discounts and taxes. If the invoice shows Sub Total, Discount, Tax, and Total rows, use the FINAL Total row — not the subtotal. If only one total is shown, use that.

For each extracted field, provide a confidence level (high, medium, or low) as a separate suffixed field (e.g. customerNameConfidence).

Mark suspicious as true if any of these apply:
- Date looks wrong (far future, very old, or malformed)
- Amount is unusual (zero, negative, or very large)
- Document does not look like an invoice
- Text looks garbled or corrupted

Return null for fields you cannot find — do NOT guess. For null fields, set confidence to "low".
Do not return field label text (e.g. "Invoice No", "Date", "Total") as field values — these are labels, not actual data. Return null instead.

Return your answer as a JSON object matching the schema above. Output ONLY the JSON — no markdown, no commentary.`;

// ---------------------------------------------------------------------------
// Regex NPI fallback — scans OCR text for NPI patterns the LLM may have missed
// ---------------------------------------------------------------------------

export function extractNpiFromOcrText(ocrText: string): string | null {
  const patterns: RegExp[] = [
    /NPI[:\s]*(\d{10})/i,
    /Provider\s*(?:NPI|ID)[:\s]*(\d{10})/i,
    /National\s*Provider\s*Identifier[:\s]*(\d{10})/i,
  ];

  for (const pattern of patterns) {
    const match = ocrText.match(pattern);
    if (match?.[1]) {
      return match[1];
    }
  }

  return null;
}

// ---------------------------------------------------------------------------
// Main routing function: OCR JSON → LLM extraction → deterministic routing
// ---------------------------------------------------------------------------

export async function routeInvoice(
  ocrJson: GlmOcrResponse,
  fileBuffer?: Buffer,
): Promise<RoutingDecision> {
  // Call LLM — GLM-5-turbo returns JSON in text content (no structured output support).
  // We parse and validate client-side with Zod.
  const { text } = await generateText({
    model: getZhipu()("glm-5-turbo"),
    prompt: `${EXTRACTION_PROMPT}\n\n## OCR Output\n\n${ocrJson.md_results}`,
  });

  if (!text) {
    throw new Error("LLM returned empty response");
  }

  // Extract JSON from the response (may be wrapped in markdown code blocks)
  const jsonMatch =
    text.match(/```(?:json)?\s*([\s\S]*?)```/) ?? text.match(/(\{[\s\S]*\})/);
  if (!jsonMatch) {
    throw new Error(`LLM response is not JSON: ${text.substring(0, 200)}`);
  }

  const parsed: unknown = JSON.parse(jsonMatch[1]);
  const output = ExtractionAndRoutingSchema.parse(parsed);

  // Regex NPI fallback — if LLM missed the provider ID, try regex patterns on raw OCR text
  if (output.providerId === null) {
    const regexNpi = extractNpiFromOcrText(ocrJson.md_results);
    if (regexNpi !== null) {
      output.providerId = regexNpi;
      output.providerIdConfidence = "medium";
    }
  }

  // Vision NPI fallback — if regex also failed, use glm-5v-turbo to read text in images
  // (e.g., styled headers where NPIs are rendered as graphics, invisible to GLM-OCR)
  if (output.providerId === null && fileBuffer) {
    const visionNpi = await resolveNpiVision(fileBuffer);
    if (visionNpi !== null) {
      output.providerId = visionNpi;
      output.providerIdConfidence = "medium";
    }
  }

  // Apply deterministic routing rules
  const { reasons, fields, perFieldConfidence } = applyRoutingRules(output);
  const action = reasons.length > 0 ? "flag_for_review" : "auto_post";

  return { action, reasons, fields, perFieldConfidence };
}
