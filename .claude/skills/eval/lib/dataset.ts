/**
 * Golden dataset — 10 test scenarios for the eval harness.
 *
 * Each scenario defines:
 *   - What PDF to score (output filename pointing into tests/PDFs/)
 *   - What the extraction pipeline should produce (expected fields, confidence, action, reasons)
 *
 * Ground truth is calibrated against actual pipeline output (--calibrate).
 * The pipeline processes: PDF → GLM-OCR → LLM extraction → deterministic routing.
 *
 * Known limitation: the CraftMyPDF Easy template renders `company_name` as a
 * styled header image. Any NPI text embedded in `company_name` is invisible to
 * OCR, so providerId is always null for easy-template scenarios. The Complex
 * template's `footer` override is similarly not rendered. This means no
 * scenario currently achieves auto_post — all route to flag_for_review.
 *
 * Scenario coverage:
 *   10 flag_for_review (various combinations of INCOMPLETE + BUSINESS_RULES)
 *     - 3 "would-be auto_post" (INCOMPLETE only: providerId null)
 *     - 4 single-signal (INCOMPLETE or BUSINESS_RULES)
 *     - 3 multi-signal (INCOMPLETE + BUSINESS_RULES)
 */
import type { EvalScenario } from "./types";

export const GOLDEN_DATASET: EvalScenario[] = [
  // ═══════════════════════════════════════════════════════════════════════
  // "Would-be auto_post" (3) — clean invoices, but providerId is null
  // because NPIs in company_name render as images (invisible to OCR).
  // If @score-invoice gains NPI extraction from images, these should
  // flip back to auto_post.
  // ═══════════════════════════════════════════════════════════════════════

  {
    id: "pristine-healthcare-easy",
    description:
      "Easy template with valid NPI in company_name. NPI renders as image → invisible to OCR → providerId null. All other fields extracted correctly.",
    template: "easy",
    dataOverrides: {
      company_name: "HealthyCo Medical Group\nNPI: 1234567890",
    },
    outputFile: "eval_pristine_healthcare_easy.pdf",
    expectedFields: {
      customerName: "Metro Health Clinic",
      referenceNumber: "INV-2024-00123",
      providerId: null,
      dateOfService: "2024-06-15",
      totalAmount: 557.89,
    },
    expectedConfidence: {
      customerName: "high",
      referenceNumber: "high",
      providerId: "low",
      dateOfService: "high",
      totalAmount: "high",
    },
    expectedAction: "flag_for_review",
    expectedReasons: ["INCOMPLETE: providerId is null"],
    difficulty: "easy",
    softConfidence: true,
  },
  {
    id: "pristine-healthcare-complex",
    description:
      "Complex template. Footer with NPI not rendered → providerId null. OCR truncates referenceNumber. Total is exact (no discount/tax on complex template).",
    template: "complex",
    dataOverrides: {
      footer: "Provider NPI: 3344556677. Payment due within 30 days.",
    },
    outputFile: "eval_pristine_healthcare_complex.pdf",
    expectedFields: {
      customerName: "Cardiology Specialists LLC",
      referenceNumber: "INV-CMPLX-202",
      providerId: null,
      dateOfService: "2024-08-22",
      totalAmount: 1205,
    },
    expectedConfidence: {
      customerName: "high",
      referenceNumber: "high",
      providerId: "low",
      dateOfService: "high",
      totalAmount: "high",
    },
    expectedAction: "flag_for_review",
    expectedReasons: ["INCOMPLETE: providerId is null"],
    difficulty: "medium",
    softConfidence: true,
  },
  {
    id: "pristine-healthcare-easy-2",
    description:
      "Easy template with a different valid NPI in company_name. Same image invisibility issue as pristine-healthcare-easy.",
    template: "easy",
    dataOverrides: {
      company_name: "DiagLab Corp\nNPI: 5566778899",
    },
    outputFile: "eval_pristine_healthcare_easy2.pdf",
    expectedFields: {
      customerName: "Metro Health Clinic",
      referenceNumber: "INV-2024-00123",
      providerId: null,
      dateOfService: "2024-06-15",
      totalAmount: 557.89,
    },
    expectedConfidence: {
      customerName: "high",
      referenceNumber: "high",
      providerId: "low",
      dateOfService: "high",
      totalAmount: "high",
    },
    expectedAction: "flag_for_review",
    expectedReasons: ["INCOMPLETE: providerId is null"],
    difficulty: "easy",
    softConfidence: true,
  },

  // ═══════════════════════════════════════════════════════════════════════
  // FLAG scenarios — single signal (4)
  // ═══════════════════════════════════════════════════════════════════════

  {
    id: "missing-provider",
    description:
      "Easy template with no NPI in data. providerId is null. Should flag for INCOMPLETE.",
    template: "easy",
    dataOverrides: {},
    outputFile: "eval_missing_provider.pdf",
    expectedFields: {
      customerName: "Metro Health Clinic",
      referenceNumber: "INV-2024-00123",
      providerId: null,
      dateOfService: "2024-06-15",
      totalAmount: 557.89,
    },
    expectedConfidence: {
      customerName: "high",
      referenceNumber: "high",
      providerId: "low",
      dateOfService: "high",
      totalAmount: "high",
    },
    expectedAction: "flag_for_review",
    expectedReasons: ["INCOMPLETE: providerId is null"],
    difficulty: "easy",
    softConfidence: true,
  },
  {
    id: "invalid-provider",
    description:
      "Easy template with invalid NPI in company_name. NPI renders as image → providerId is null → INCOMPLETE. Currently tests same signal as missing-provider. When NPI extraction improves, should flip to INVALID (9999999999 not in registry).",
    template: "easy",
    dataOverrides: {
      company_name: "Unknown Clinic\nNPI: 9999999999",
    },
    outputFile: "eval_invalid_provider.pdf",
    expectedFields: {
      customerName: "Metro Health Clinic",
      referenceNumber: "INV-2024-00123",
      providerId: null,
      dateOfService: "2024-06-15",
      totalAmount: 557.89,
    },
    expectedConfidence: {
      customerName: "high",
      referenceNumber: "high",
      providerId: "low",
      dateOfService: "high",
      totalAmount: "high",
    },
    expectedAction: "flag_for_review",
    expectedReasons: ["INCOMPLETE: providerId is null"],
    difficulty: "easy",
    softConfidence: true,
  },
  {
    id: "empty-invoice",
    description:
      "Easy template with all fields wiped. Should flag for INCOMPLETE ×3 (customerName, referenceNumber, providerId) + BUSINESS_RULES (totalAmount=0).",
    template: "easy",
    dataOverrides: {
      invoice_number: "",
      date: "",
      due_date: "",
      company_name: "",
      email: "",
      client: "",
      client_address: "",
      client_address2: "",
      client_address3: "",
      items: [],
      gross_total: 0,
    },
    outputFile: "eval_empty_invoice.pdf",
    expectedFields: {
      customerName: null,
      referenceNumber: null,
      providerId: null,
      dateOfService: null,
      totalAmount: 0,
    },
    expectedConfidence: {},
    expectedAction: "flag_for_review",
    expectedReasons: [
      "INCOMPLETE: customerName is null",
      "INCOMPLETE: referenceNumber is null",
      "INCOMPLETE: providerId is null",
      "BUSINESS_RULES: totalAmount out of range",
    ],
    difficulty: "hard",
    softConfidence: true,
  },
  {
    id: "zero-amount",
    description:
      "Easy template with valid NPI in company_name and zero amount. NPI invisible → INCOMPLETE. Zero total → BUSINESS_RULES.",
    template: "easy",
    dataOverrides: {
      company_name: "Greenfield Medical\nNPI: 9988776655",
      items: [
        {
          description: "Consultation (no charge)",
          quantity: 1,
          unit_price: 0,
          total: 0,
        },
      ],
      gross_total: 0,
    },
    outputFile: "eval_zero_amount.pdf",
    expectedFields: {
      customerName: "Metro Health Clinic",
      referenceNumber: "INV-2024-00123",
      providerId: null,
      dateOfService: "2024-06-15",
      totalAmount: 0,
    },
    expectedConfidence: {
      totalAmount: "high",
    },
    expectedAction: "flag_for_review",
    expectedReasons: [
      "INCOMPLETE: providerId is null",
      "BUSINESS_RULES: totalAmount out of range",
    ],
    difficulty: "medium",
    softConfidence: true,
  },

  // ═══════════════════════════════════════════════════════════════════════
  // FLAG scenarios — multi-signal: INCOMPLETE + BUSINESS_RULES (3)
  // ═══════════════════════════════════════════════════════════════════════

  {
    id: "old-date",
    description:
      "Easy template with valid NPI in company_name and date in 1904. NPI invisible → INCOMPLETE. Old date → BUSINESS_RULES.",
    template: "easy",
    dataOverrides: {
      date: "1904-05-08",
      due_date: "1904-06-08",
      company_name: "Greenfield Medical\nNPI: 9988776655",
    },
    outputFile: "eval_old_date.pdf",
    expectedFields: {
      customerName: "Metro Health Clinic",
      referenceNumber: "INV-2024-00123",
      providerId: null,
      dateOfService: "1904-05-08",
      totalAmount: 557.89,
    },
    expectedConfidence: {
      dateOfService: "high",
    },
    expectedAction: "flag_for_review",
    expectedReasons: [
      "INCOMPLETE: providerId is null",
      "BUSINESS_RULES: dateOfService out of range",
    ],
    difficulty: "medium",
    softConfidence: true,
  },
  {
    id: "future-date",
    description:
      "Easy template with valid NPI in company_name and date in 2100. NPI invisible → INCOMPLETE. Future date → BUSINESS_RULES.",
    template: "easy",
    dataOverrides: {
      date: "2100-01-01",
      due_date: "2100-02-01",
      company_name: "Greenfield Medical\nNPI: 9988776655",
    },
    outputFile: "eval_future_date.pdf",
    expectedFields: {
      customerName: "Metro Health Clinic",
      referenceNumber: "INV-2024-00123",
      providerId: null,
      dateOfService: "2100-01-01",
      totalAmount: 557.89,
    },
    expectedConfidence: {
      dateOfService: "high",
    },
    expectedAction: "flag_for_review",
    expectedReasons: [
      "INCOMPLETE: providerId is null",
      "BUSINESS_RULES: dateOfService out of range",
    ],
    difficulty: "medium",
    softConfidence: true,
  },
  {
    id: "huge-amount",
    description:
      "Easy template with valid NPI in company_name and rendered total > $1M. NPI invisible → INCOMPLETE. Amount out of range → BUSINESS_RULES.",
    template: "easy",
    dataOverrides: {
      company_name: "Greenfield Medical\nNPI: 9988776655",
      items: [
        {
          description: "Major surgical procedure",
          quantity: 1,
          unit_price: 2000000,
          total: 2000000,
        },
      ],
      gross_total: 2000000,
    },
    outputFile: "eval_huge_amount.pdf",
    expectedFields: {
      customerName: "Metro Health Clinic",
      referenceNumber: "INV-2024-00123",
      providerId: null,
      dateOfService: "2024-06-15",
      totalAmount: 1539000,
    },
    expectedConfidence: {
      totalAmount: "high",
    },
    expectedAction: "flag_for_review",
    expectedReasons: [
      "INCOMPLETE: providerId is null",
      "BUSINESS_RULES: totalAmount out of range",
    ],
    difficulty: "medium",
    softConfidence: true,
  },
];
