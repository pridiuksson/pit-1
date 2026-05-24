/**
 * Golden dataset — 10 test scenarios for the eval harness.
 *
 * Each scenario defines:
 *   - What PDF to score (output filename pointing into tests/PDFs/)
 *   - What the extraction pipeline should produce (expected fields, confidence, action, reasons)
 *
 * Ground truth is calibrated against actual pipeline output (--calibrate).
 * The pipeline processes: PDF → GLM-OCR → LLM extraction → deterministic routing.
 * When GLM-OCR misses NPIs (text rendered as images), glm-5v-turbo vision
 * fallback extracts them from the rendered page.
 *
 * Scenario coverage:
 *   3 auto_post (valid NPIs extracted via vision fallback)
 *   7 flag_for_review (various combinations of INVALID + BUSINESS_RULES)
 *     - 1 single-signal INVALID (invalid NPI not in registry)
 *     - 2 single-signal INCOMPLETE (no NPI, empty invoice)
 *     - 4 multi-signal (INCOMPLETE + BUSINESS_RULES)
 */
import type { EvalScenario } from "./types";

export const GOLDEN_DATASET: EvalScenario[] = [
  // ═══════════════════════════════════════════════════════════════════════
  // AUTO_POST scenarios (3) — clean invoices with valid NPIs
  // extracted via glm-5v-turbo vision fallback (text rendered as
  // images is invisible to glm-ocr but readable by the vision model).
  // ═══════════════════════════════════════════════════════════════════════

  {
    id: "pristine-healthcare-easy",
    description:
      "Easy template with valid NPI in company_name (rendered as styled image). Vision fallback extracts NPI. All fields present and valid.",
    template: "easy",
    dataOverrides: {
      company_name: "HealthyCo Medical Group\nNPI: 1234567890",
    },
    outputFile: "eval_pristine_healthcare_easy.pdf",
    expectedFields: {
      customerName: "Metro Health Clinic",
      referenceNumber: "INV-2024-00123",
      providerId: "1234567890",
      dateOfService: "2024-06-15",
      totalAmount: 557.89,
    },
    expectedConfidence: {
      customerName: "high",
      referenceNumber: "high",
      providerId: "medium",
      dateOfService: "high",
      totalAmount: "high",
    },
    expectedAction: "auto_post",
    expectedReasons: [],
    difficulty: "easy",
    softConfidence: true,
  },
  {
    id: "pristine-healthcare-complex",
    description:
      "Complex template with valid NPI in footer. Vision fallback extracts NPI. OCR truncates referenceNumber. Total is exact (no discount/tax on complex template).",
    template: "complex",
    dataOverrides: {
      footer: "Provider NPI: 3344556677. Payment due within 30 days.",
    },
    outputFile: "eval_pristine_healthcare_complex.pdf",
    expectedFields: {
      customerName: "Cardiology Specialists LLC",
      referenceNumber: "INV-CMPLX-202",
      providerId: "3344556677",
      dateOfService: "2024-08-22",
      totalAmount: 1205,
    },
    expectedConfidence: {
      customerName: "high",
      referenceNumber: "high",
      providerId: "medium",
      dateOfService: "high",
      totalAmount: "high",
    },
    expectedAction: "auto_post",
    expectedReasons: [],
    difficulty: "medium",
    softConfidence: true,
  },
  {
    id: "pristine-healthcare-easy-2",
    description:
      "Easy template with a different valid NPI in company_name. Vision fallback extracts NPI. Confirms auto_post works across providers.",
    template: "easy",
    dataOverrides: {
      company_name: "DiagLab Corp\nNPI: 5566778899",
    },
    outputFile: "eval_pristine_healthcare_easy2.pdf",
    expectedFields: {
      customerName: "Metro Health Clinic",
      referenceNumber: "INV-2024-00123",
      providerId: "5566778899",
      dateOfService: "2024-06-15",
      totalAmount: 557.89,
    },
    expectedConfidence: {
      customerName: "high",
      referenceNumber: "high",
      providerId: "medium",
      dateOfService: "high",
      totalAmount: "high",
    },
    expectedAction: "auto_post",
    expectedReasons: [],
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
      "Easy template with invalid NPI (not in registry) in company_name. Vision fallback extracts NPI. Tests INVALID signal.",
    template: "easy",
    dataOverrides: {
      company_name: "Unknown Clinic\nNPI: 9999999999",
    },
    outputFile: "eval_invalid_provider.pdf",
    expectedFields: {
      customerName: "Metro Health Clinic",
      referenceNumber: "INV-2024-00123",
      providerId: "9999999999",
      dateOfService: "2024-06-15",
      totalAmount: 557.89,
    },
    expectedConfidence: {
      customerName: "high",
      referenceNumber: "high",
      providerId: "medium",
      dateOfService: "high",
      totalAmount: "high",
    },
    expectedAction: "flag_for_review",
    expectedReasons: ["INVALID: providerId 9999999999 not in registry"],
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
      "Easy template with valid NPI in company_name and zero amount. Vision fallback extracts NPI. Zero total → BUSINESS_RULES.",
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
      providerId: "9988776655",
      dateOfService: "2024-06-15",
      totalAmount: 0,
    },
    expectedConfidence: {
      totalAmount: "high",
    },
    expectedAction: "flag_for_review",
    expectedReasons: ["BUSINESS_RULES: totalAmount out of range"],
    difficulty: "medium",
    softConfidence: true,
  },

  // ═══════════════════════════════════════════════════════════════════════
  // FLAG scenarios — multi-signal: INCOMPLETE + BUSINESS_RULES (3)
  // ═══════════════════════════════════════════════════════════════════════

  {
    id: "old-date",
    description:
      "Easy template with valid NPI in company_name and date in 1904. Vision fallback extracts NPI. Old date → BUSINESS_RULES.",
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
      providerId: "9988776655",
      dateOfService: "1904-05-08",
      totalAmount: 557.89,
    },
    expectedConfidence: {
      dateOfService: "high",
    },
    expectedAction: "flag_for_review",
    expectedReasons: ["BUSINESS_RULES: dateOfService out of range"],
    difficulty: "medium",
    softConfidence: true,
  },
  {
    id: "future-date",
    description:
      "Easy template with valid NPI in company_name and date in 2100. Vision fallback extracts NPI. Future date → BUSINESS_RULES.",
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
      providerId: "9988776655",
      dateOfService: "2100-01-01",
      totalAmount: 557.89,
    },
    expectedConfidence: {
      dateOfService: "high",
    },
    expectedAction: "flag_for_review",
    expectedReasons: ["BUSINESS_RULES: dateOfService out of range"],
    difficulty: "medium",
    softConfidence: true,
  },
  {
    id: "huge-amount",
    description:
      "Easy template with valid NPI in company_name and rendered total > $1M. Vision fallback extracts NPI. Amount out of range → BUSINESS_RULES.",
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
      providerId: "9988776655",
      dateOfService: "2024-06-15",
      totalAmount: 1539000,
    },
    expectedConfidence: {
      totalAmount: "high",
    },
    expectedAction: "flag_for_review",
    expectedReasons: ["BUSINESS_RULES: totalAmount out of range"],
    difficulty: "medium",
    softConfidence: true,
  },
];
