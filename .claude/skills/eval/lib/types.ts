/**
 * Eval skill types — self-contained, no imports from src/lib/.
 *
 * Defines the data contracts for the eval harness:
 * scenarios, results, failures, and improvement suggestions.
 */

// ---------------------------------------------------------------------------
// Core domain types
// ---------------------------------------------------------------------------

export type FieldName =
  | "customerName"
  | "referenceNumber"
  | "providerId"
  | "dateOfService"
  | "totalAmount";

export type RoutingAction = "auto_post" | "flag_for_review";
export type ConfidenceLevel = "high" | "medium" | "low";
export type Difficulty = "easy" | "medium" | "hard";

// ---------------------------------------------------------------------------
// Scenario definition (ground truth)
// ---------------------------------------------------------------------------

export interface EvalScenario {
  /** Unique scenario identifier */
  id: string;
  /** Human-readable description of what this scenario tests */
  description: string;
  /** Which CraftMyPDF template to use */
  template: "easy" | "complex" | "horrible";
  /** Data overrides to merge over the template's sample data */
  dataOverrides: Record<string, unknown>;
  /** Output filename for the generated PDF (saved to tests/PDFs/) */
  outputFile: string;
  /** Expected extracted field values */
  expectedFields: Record<FieldName, string | number | null>;
  /** Expected per-field confidence (undefined = don't check) */
  expectedConfidence: Partial<Record<FieldName, ConfidenceLevel>>;
  /** Expected routing action */
  expectedAction: RoutingAction;
  /** Expected reason substrings — each must appear in at least one actual reason */
  expectedReasons: string[];
  /** Difficulty rating */
  difficulty: Difficulty;
  /**
   * If true, confidence mismatches are warnings not failures.
   * Use for scenarios where LLM confidence is inherently non-deterministic.
   */
  softConfidence?: boolean;
  /**
   * If true, only assert routing action, skip field-level assertions.
   * Use for smoke tests / stress tests where exact extraction is unpredictable.
   */
  smokeTest?: boolean;
}

// ---------------------------------------------------------------------------
// Evaluation result types
// ---------------------------------------------------------------------------

export type ScenarioStatus = "completed" | "skipped" | "error";

export type FailureCategory =
  | "field_mismatch"
  | "confidence_mismatch"
  | "action_mismatch"
  | "reason_missing"
  | "pipeline_error";

export interface EvalFailure {
  scenarioId: string;
  category: FailureCategory;
  field?: FieldName;
  expected: unknown;
  actual: unknown;
  message: string;
}

export interface ScenarioResult {
  scenarioId: string;
  /** Whether the scenario was completed, skipped, or errored */
  status: ScenarioStatus;
  /** Actual routing action from the pipeline */
  action: RoutingAction;
  /** Actual reasons from the pipeline */
  reasons: string[];
  /** Actual extracted fields */
  fields: Record<FieldName, string | number | null>;
  /** Actual per-field confidence */
  perFieldConfidence: Partial<Record<FieldName, ConfidenceLevel>>;
  /** Whether each field matched expected */
  fieldMatches: Partial<Record<FieldName, boolean>>;
  /** Whether each confidence matched expected */
  confidenceMatches: Record<string, boolean>;
  /** Whether routing action matched */
  actionMatch: boolean;
  /** Whether all expected reasons were found */
  reasonsMatch: boolean;
  /** Failures for this scenario */
  failures: EvalFailure[];
  /** Wall-clock time for this scenario (ms) */
  durationMs: number;
  /** Whether OCR result came from cache */
  fromCache: boolean;
  /** Pipeline error if one occurred */
  error?: string;
}

// ---------------------------------------------------------------------------
// Aggregate eval result
// ---------------------------------------------------------------------------

export interface EvalResult {
  /** ISO timestamp of this eval run */
  timestamp: string;
  /** Total number of scenarios */
  totalScenarios: number;
  /** Field extraction accuracy (0–1) */
  fieldAccuracy: number;
  /** Per-field accuracy breakdown */
  perFieldAccuracy: Record<FieldName, number>;
  /** Confidence calibration accuracy (0–1) */
  confidenceAccuracy: number;
  /** Routing decision accuracy (0–1) */
  routingAccuracy: number;
  /** Auto_post scenario accuracy (0–1) — critical for trust */
  autoPostAccuracy: number;
  /** Per-scenario results */
  results: ScenarioResult[];
  /** All failures across all scenarios */
  failures: EvalFailure[];
  /** Improvement suggestions from reflect analysis */
  suggestions: ReflectSuggestion[];
  /** Total wall-clock time (ms) */
  totalDurationMs: number;
}

// ---------------------------------------------------------------------------
// Reflect (improvement suggestions)
// ---------------------------------------------------------------------------

export type ReflectCategory =
  | "extraction"
  | "confidence"
  | "routing"
  | "prompt"
  | "business_rules"
  | "ground_truth";

export type ReflectSeverity = "high" | "medium" | "low";

export interface ReflectSuggestion {
  category: ReflectCategory;
  severity: ReflectSeverity;
  /** One-line summary of the suggestion */
  message: string;
  /** Which scenarios triggered this suggestion */
  affectedScenarios: string[];
  /** Evidence from the eval run */
  evidence: string;
}

// ---------------------------------------------------------------------------
// Harness options
// ---------------------------------------------------------------------------

export interface EvalOptions {
  /** Skip PDF generation (use existing files) */
  skipGeneration: boolean;
  /** Force PDF regeneration even if files exist */
  regenerate: boolean;
  /** Use OCR cache when available */
  useCache: boolean;
  /** Include smoke tests in accuracy calculations */
  includeSmokeTests: boolean;
  /** Maximum time per scenario (ms) */
  timeoutMs: number;
  /** Output JSON for machine consumption */
  json: boolean;
  /** Filter to specific scenario IDs (comma-separated) */
  scenarios?: string[];
  /** Output proposed ground truth for calibration */
  calibrate: boolean;
}
