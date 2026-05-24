/**
 * Reflect — analyzes eval failures and generates improvement suggestions.
 *
 * Starts as a simple category counter + pattern detector.
 * After 5-10 real eval runs, codify the patterns you actually see.
 *
 * The reflect module is OBSERVER-only — it outputs suggestions, never code patches.
 * The human (or a separate @work skill) decides what to apply.
 */
import type {
  ScenarioResult,
  EvalFailure,
  ReflectSuggestion,
  ReflectCategory,
  ReflectSeverity,
  FieldName,
} from "./types";

// ---------------------------------------------------------------------------
// Main reflect function
// ---------------------------------------------------------------------------

export function reflect(results: ScenarioResult[]): ReflectSuggestion[] {
  const suggestions: ReflectSuggestion[] = [];
  const failures = results.flatMap((r) => r.failures);

  if (failures.length === 0) return suggestions;

  // Group failures by category
  const byCategory = groupBy(failures, (f) => f.category);

  // Analyze each failure category
  analyzeFieldMismatches(
    byCategory.get("field_mismatch"),
    results,
    suggestions,
  );
  analyzeConfidenceMismatches(
    byCategory.get("confidence_mismatch"),
    results,
    suggestions,
  );
  analyzeActionMismatches(
    byCategory.get("action_mismatch"),
    results,
    suggestions,
  );
  analyzeReasonMissing(byCategory.get("reason_missing"), results, suggestions);
  analyzePipelineErrors(byCategory.get("pipeline_error"), results, suggestions);

  // Ground truth staleness detection
  analyzeGroundTruthStaleness(results, suggestions);

  // Sort by severity (high first)
  const severityOrder: Record<ReflectSeverity, number> = {
    high: 0,
    medium: 1,
    low: 2,
  };
  suggestions.sort(
    (a, b) => severityOrder[a.severity] - severityOrder[b.severity],
  );

  return suggestions;
}

// ---------------------------------------------------------------------------
// Pattern analyzers
// ---------------------------------------------------------------------------

function analyzeFieldMismatches(
  failures: EvalFailure[] | undefined,
  results: ScenarioResult[],
  suggestions: ReflectSuggestion[],
): void {
  if (!failures || failures.length === 0) return;

  // Count per-field failures
  const fieldFailureCounts = new Map<FieldName, EvalFailure[]>();
  for (const f of failures) {
    if (f.field) {
      const existing = fieldFailureCounts.get(f.field) || [];
      existing.push(f);
      fieldFailureCounts.set(f.field, existing);
    }
  }

  // Generate suggestion per failing field
  for (const [field, fails] of fieldFailureCounts) {
    const affectedIds = fails.map((f) => f.scenarioId);
    const totalScenariosWithField = results.filter(
      (r) => r.fieldMatches[field] !== undefined,
    ).length;
    const failureRate = fails.length / Math.max(totalScenariosWithField, 1);

    let category: ReflectCategory;
    let message: string;
    let severity: ReflectSeverity;

    if (field === "providerId") {
      category = "extraction";
      severity = failureRate > 0.5 ? "high" : "medium";
      message =
        `providerId extraction failing ${fails.length}/${totalScenariosWithField} times. ` +
        `The LLM may not reliably extract NPIs from free-text fields. ` +
        `Consider: (1) adding explicit examples to the extraction prompt showing NPIs in company names and footers, ` +
        `(2) adding a post-processing step that regex-matches NPI patterns in OCR text.`;
    } else if (field === "customerName") {
      category = "extraction";
      severity = failureRate > 0.5 ? "high" : "medium";
      message =
        `customerName extraction failing ${fails.length}/${totalScenariosWithField} times. ` +
        `The LLM may be confused by layout variations. ` +
        `Consider: (1) clarifying in the prompt that customerName comes from 'client'/'bill_to' fields, ` +
        `(2) adding layout-specific examples to the prompt.`;
    } else if (field === "referenceNumber") {
      category = "extraction";
      severity = "medium";
      message =
        `referenceNumber extraction failing ${fails.length}/${totalScenariosWithField} times. ` +
        `The LLM may be extracting labels instead of values or missing the field. ` +
        `Consider: (1) adding examples of reference numbers in the prompt, ` +
        `(2) adding a negative example showing 'Invoice No' is a label, not a value.`;
    } else if (field === "dateOfService") {
      category = "extraction";
      severity = "medium";
      message =
        `dateOfService extraction failing ${fails.length}/${totalScenariosWithField} times. ` +
        `Date format variations may confuse the LLM. ` +
        `Consider: (1) specifying date format expectations in the prompt, ` +
        `(2) adding a post-processing normalization step.`;
    } else if (field === "totalAmount") {
      category = "extraction";
      severity = "medium";
      message =
        `totalAmount extraction failing ${fails.length}/${totalScenariosWithField} times. ` +
        `Amount extraction may be affected by discount/tax computations or missing explicit total rows. ` +
        `Consider: (1) clarifying in the prompt to use the gross/final total, ` +
        `(2) handling currency formatting differences.`;
    } else {
      category = "extraction";
      severity = "low";
      message = `${field} extraction failing ${fails.length} times. Review the extraction prompt for this field.`;
    }

    const evidence = fails
      .slice(0, 3)
      .map(
        (f) =>
          `${f.scenarioId}: expected "${String(f.expected)}" got "${String(f.actual)}"`,
      )
      .join("; ");

    suggestions.push({
      category,
      severity,
      message,
      affectedScenarios: [...new Set(affectedIds)],
      evidence,
    });
  }
}

function analyzeConfidenceMismatches(
  failures: EvalFailure[] | undefined,
  _results: ScenarioResult[],
  suggestions: ReflectSuggestion[],
): void {
  if (!failures || failures.length === 0) return;

  // Check if confidence mismatches are systematic
  const highConfidenceOnWrong = failures.filter(
    (f) => f.expected === "low" && f.actual === "high",
  );
  const lowConfidenceOnCorrect = failures.filter(
    (f) => f.expected === "high" && f.actual === "low",
  );

  if (highConfidenceOnWrong.length > 0) {
    suggestions.push({
      category: "confidence",
      severity: "high",
      message:
        `LLM reports high confidence on ${highConfidenceOnWrong.length} field(s) that are actually wrong. ` +
        `This is the worst case — overconfidence on incorrect extractions means the confidence signal is unreliable. ` +
        `Consider: (1) adding calibration examples to the prompt, ` +
        `(2) making the confidence instructions more conservative.`,
      affectedScenarios: [
        ...new Set(highConfidenceOnWrong.map((f) => f.scenarioId)),
      ],
      evidence: highConfidenceOnWrong
        .slice(0, 3)
        .map(
          (f) => `${f.scenarioId}: expected "${f.expected}" got "${f.actual}"`,
        )
        .join("; "),
    });
  }

  if (lowConfidenceOnCorrect.length > 0) {
    suggestions.push({
      category: "confidence",
      severity: "low",
      message:
        `LLM reports low confidence on ${lowConfidenceOnCorrect.length} field(s) that are actually correct. ` +
        `Underconfidence is benign (causes false flag_for_review) but hurts auto_post rate. ` +
        `Consider adjusting the confidence calibration in the prompt.`,
      affectedScenarios: [
        ...new Set(lowConfidenceOnCorrect.map((f) => f.scenarioId)),
      ],
      evidence: lowConfidenceOnCorrect
        .slice(0, 3)
        .map(
          (f) => `${f.scenarioId}: expected "${f.expected}" got "${f.actual}"`,
        )
        .join("; "),
    });
  }
}

function analyzeActionMismatches(
  failures: EvalFailure[] | undefined,
  _results: ScenarioResult[],
  suggestions: ReflectSuggestion[],
): void {
  if (!failures || failures.length === 0) return;

  const falseAutoPost = failures.filter(
    (f) => f.expected === "flag_for_review" && f.actual === "auto_post",
  );
  const falseFlag = failures.filter(
    (f) => f.expected === "auto_post" && f.actual === "flag_for_review",
  );

  if (falseAutoPost.length > 0) {
    suggestions.push({
      category: "routing",
      severity: "high",
      message:
        `CRITICAL: ${falseAutoPost.length} scenario(s) that should flag_for_review are routing to auto_post. ` +
        `This means invoices requiring human review are being auto-processed — a business risk. ` +
        `Check: (1) are routing rules catching all failure signals? ` +
        `(2) is the LLM hallucinating correct values for fields that should be null?`,
      affectedScenarios: falseAutoPost.map((f) => f.scenarioId),
      evidence: falseAutoPost
        .map((f) => `${f.scenarioId}: expected flag_for_review got auto_post`)
        .join("; "),
    });
  }

  if (falseFlag.length > 0) {
    suggestions.push({
      category: "routing",
      severity: "medium",
      message:
        `${falseFlag.length} scenario(s) that should auto_post are routing to flag_for_review. ` +
        `This means the pipeline is overly conservative — valid invoices need manual review. ` +
        `Check: (1) are routing rules too strict? ` +
        `(2) is the LLM assigning low confidence to correct extractions? ` +
        `(3) is providerId extraction working for the auto_post scenarios?`,
      affectedScenarios: falseFlag.map((f) => f.scenarioId),
      evidence: falseFlag
        .map((f) => `${f.scenarioId}: expected auto_post got flag_for_review`)
        .join("; "),
    });
  }
}

function analyzeReasonMissing(
  failures: EvalFailure[] | undefined,
  _results: ScenarioResult[],
  suggestions: ReflectSuggestion[],
): void {
  if (!failures || failures.length === 0) return;

  suggestions.push({
    category: "business_rules",
    severity: "medium",
    message:
      `${failures.length} expected routing reason(s) not found in actual reasons. ` +
      `The pipeline may be missing a signal or the signal wording differs from expected. ` +
      `Check: (1) does the expected reason substring actually appear in any actual reason? ` +
      `(2) is the routing code producing the expected signal format?`,
    affectedScenarios: [...new Set(failures.map((f) => f.scenarioId))],
    evidence: failures
      .slice(0, 5)
      .map(
        (f) =>
          `${f.scenarioId}: expected reason "${String(f.expected)}" not found`,
      )
      .join("; "),
  });
}

function analyzePipelineErrors(
  failures: EvalFailure[] | undefined,
  _results: ScenarioResult[],
  suggestions: ReflectSuggestion[],
): void {
  if (!failures || failures.length === 0) return;

  suggestions.push({
    category: "routing",
    severity: "high",
    message:
      `${failures.length} scenario(s) hit pipeline errors (OCR or LLM call failures). ` +
      `Check: (1) API keys are valid, (2) rate limits not hit, (3) PDFs are valid.`,
    affectedScenarios: [...new Set(failures.map((f) => f.scenarioId))],
    evidence: failures
      .slice(0, 3)
      .map((f) => `${f.scenarioId}: ${String(f.actual)}`)
      .join("; "),
  });
}

// ---------------------------------------------------------------------------
// Ground truth staleness detection
// ---------------------------------------------------------------------------

/**
 * Detects when field mismatches are consistent in the same direction across
 * multiple scenarios — this suggests the ground truth in dataset.ts is wrong,
 * not the pipeline.
 *
 * Heuristic: if the SAME field has the SAME expected and SAME non-null actual
 * value across ≥3 scenarios, flag as stale ground truth.
 */
function analyzeGroundTruthStaleness(
  results: ScenarioResult[],
  suggestions: ReflectSuggestion[],
): void {
  const completedResults = results.filter((r) => r.status === "completed");
  const fieldFailures = completedResults.flatMap((r) =>
    r.failures.filter((f) => f.category === "field_mismatch"),
  );

  if (fieldFailures.length < 3) return;

  // Group by (field, expected, actual) — same mismatch pattern
  const patternKey = (f: EvalFailure) =>
    `${f.field}::${String(f.expected)}::${String(f.actual)}`;

  const patternGroups = groupBy(fieldFailures, patternKey);

  for (const [key, failures] of patternGroups) {
    if (failures.length < 3) continue;

    const [fieldStr, expectedStr, actualStr] = key.split("::");
    const field = fieldStr as FieldName;
    const actual = failures[0].actual;

    // Only suggest ground truth update if actual is non-null and consistent
    if (actual === null || actual === undefined) continue;

    // Check that actual is truly consistent (all same value)
    const allSameActual = failures.every(
      (f) => String(f.actual) === String(actual),
    );
    if (!allSameActual) continue;

    suggestions.push({
      category: "ground_truth",
      severity: "medium",
      message:
        `Ground truth may be stale for '${field}': ` +
        `expected "${expectedStr}" but consistently got "${actual}" across ${failures.length} scenarios. ` +
        `This suggests the expected value in dataset.ts doesn't match what the PDF actually renders. ` +
        `Consider running --calibrate and updating the ground truth.`,
      affectedScenarios: failures.map((f) => f.scenarioId),
      evidence: failures
        .slice(0, 5)
        .map(
          (f) => `${f.scenarioId}: expected "${expectedStr}" got "${actual}"`,
        )
        .join("; "),
    });
  }
}

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

function groupBy<T, K>(items: T[], keyFn: (item: T) => K): Map<K, T[]> {
  const map = new Map<K, T[]>();
  for (const item of items) {
    const key = keyFn(item);
    const existing = map.get(key) || [];
    existing.push(item);
    map.set(key, existing);
  }
  return map;
}
