/**
 * Eval harness — orchestrates the generate → score → compare pipeline.
 *
 * For each scenario in the golden dataset:
 *   1. Generate PDF (via CraftMyPDF API) or use existing file
 *   2. Run OCR (via GLM-OCR) with caching by file content hash
 *   3. Run routing (via routeInvoice) — always fresh, this is what we're evaluating
 *   4. Compare actual results to expected ground truth
 *
 * Imports from sibling skills:
 *   - @score-invoice/lib/extraction → extractFromPdf
 *   - @score-invoice/lib/routing → routeInvoice
 *   - @generate-pdf/scripts/templates → TEMPLATES, getTemplate
 */
import * as fs from "node:fs";
import * as path from "node:path";
import * as crypto from "node:crypto";

import type {
  EvalScenario,
  EvalResult,
  EvalOptions,
  ScenarioResult,
  EvalFailure,
  FieldName,
  ConfidenceLevel,
  RoutingAction,
  ReflectSuggestion,
} from "./types";
import { matchField, matchConfidence, matchReason } from "./matchers";
import { GOLDEN_DATASET } from "./dataset";
import { reflect } from "./reflect";

// Import from sibling skills
import { extractFromPdf } from "../../score-invoice/lib/extraction";
import { routeInvoice } from "../../score-invoice/lib/routing";
import type { GlmOcrResponse } from "../../score-invoice/lib/schemas";
import { TEMPLATES, getTemplate } from "../../generate-pdf/scripts/templates";

// ---------------------------------------------------------------------------
// Constants
// ---------------------------------------------------------------------------

const CRAFTMYPDF_API_URL = "https://api.craftmypdf.com/v1/create";
const PDF_OUT_DIR = path.resolve(process.cwd(), "tests/PDFs");
const CACHE_DIR = path.resolve(process.cwd(), ".claude/skills/eval/cache");

const FIELD_NAMES: FieldName[] = [
  "customerName",
  "referenceNumber",
  "providerId",
  "dateOfService",
  "totalAmount",
];

// ---------------------------------------------------------------------------
// PDF generation
// ---------------------------------------------------------------------------

function deepMerge(
  base: Record<string, unknown>,
  override: Record<string, unknown>,
): Record<string, unknown> {
  const result = { ...base };
  for (const [key, value] of Object.entries(override)) {
    if (
      value !== null &&
      typeof value === "object" &&
      !Array.isArray(value) &&
      result[key] !== null &&
      typeof result[key] === "object" &&
      !Array.isArray(result[key])
    ) {
      result[key] = deepMerge(
        result[key] as Record<string, unknown>,
        value as Record<string, unknown>,
      );
    } else {
      result[key] = value;
    }
  }
  return result;
}

async function generatePdf(scenario: EvalScenario): Promise<string> {
  const template = getTemplate(scenario.template);
  if (!template) {
    throw new Error(`Unknown template: ${scenario.template}`);
  }

  const apiKey = process.env.CRAFTMYPDF;
  if (!apiKey) {
    throw new Error("CRAFTMYPDF env var not set. Add it to .env.local.");
  }

  // Build data: sample + overrides
  const data = deepMerge(
    template.sampleData as Record<string, unknown>,
    scenario.dataOverrides,
  );

  const outputPath = path.join(PDF_OUT_DIR, scenario.outputFile);
  fs.mkdirSync(PDF_OUT_DIR, { recursive: true });

  // Call CraftMyPDF API
  const payload = {
    template_id: template.id,
    export_type: "json",
    expiration: 10,
    output_file: scenario.outputFile,
    data: JSON.stringify(data),
  };

  const response = await fetch(CRAFTMYPDF_API_URL, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "X-API-KEY": apiKey,
    },
    body: JSON.stringify(payload),
  });

  if (!response.ok) {
    const errorBody = await response.text();
    throw new Error(
      `CraftMyPDF API failed (${response.status}): ${errorBody.substring(0, 500)}`,
    );
  }

  const result = (await response.json()) as {
    status: string;
    file: string;
  };

  if (result.status !== "success") {
    throw new Error(`CraftMyPDF generation failed: ${JSON.stringify(result)}`);
  }

  // Download PDF
  const downloadResp = await fetch(result.file);
  if (!downloadResp.ok) {
    throw new Error(`Failed to download PDF (${downloadResp.status})`);
  }
  const buffer = Buffer.from(await downloadResp.arrayBuffer());
  fs.writeFileSync(outputPath, buffer);

  return outputPath;
}

// ---------------------------------------------------------------------------
// OCR caching (keyed on file content hash)
// ---------------------------------------------------------------------------

interface CacheEntry {
  fileHash: string;
  scenarioId: string;
  ocrResponse: GlmOcrResponse;
  timestamp: string;
}

function computeFileHash(filePath: string): string {
  const buffer = fs.readFileSync(filePath);
  return crypto
    .createHash("sha256")
    .update(buffer)
    .digest("hex")
    .substring(0, 16);
}

function getCachedOcr(
  scenarioId: string,
  filePath: string,
): GlmOcrResponse | null {
  const cachePath = path.join(CACHE_DIR, `${scenarioId}.json`);
  if (!fs.existsSync(cachePath)) return null;

  try {
    const entry: CacheEntry = JSON.parse(fs.readFileSync(cachePath, "utf-8"));
    const currentHash = computeFileHash(filePath);
    if (entry.fileHash === currentHash) {
      return entry.ocrResponse;
    }
    return null; // hash mismatch — cache stale
  } catch {
    return null; // corrupt cache file
  }
}

function saveCachedOcr(
  scenarioId: string,
  filePath: string,
  ocrResponse: GlmOcrResponse,
): void {
  fs.mkdirSync(CACHE_DIR, { recursive: true });
  const entry: CacheEntry = {
    fileHash: computeFileHash(filePath),
    scenarioId,
    ocrResponse,
    timestamp: new Date().toISOString(),
  };
  const cachePath = path.join(CACHE_DIR, `${scenarioId}.json`);
  fs.writeFileSync(cachePath, JSON.stringify(entry, null, 2));
}

// ---------------------------------------------------------------------------
// Single scenario runner
// ---------------------------------------------------------------------------

async function runScenario(
  scenario: EvalScenario,
  options: EvalOptions,
): Promise<ScenarioResult> {
  const startTime = Date.now();
  const failures: EvalFailure[] = [];

  // --- Step 1: Ensure PDF exists ---
  const pdfPath = path.join(PDF_OUT_DIR, scenario.outputFile);
  let generatedNow = false;

  if (!options.skipGeneration) {
    if (!fs.existsSync(pdfPath) || options.regenerate) {
      await generatePdf(scenario);
      generatedNow = true;
    }
  }

  if (!fs.existsSync(pdfPath)) {
    // No PDF and generation was skipped → SKIPPED, not a pipeline error
    const result = skippedScenarioResult(scenario.id);
    result.error = `PDF not found: ${pdfPath} (generation skipped)`;
    result.durationMs = Date.now() - startTime;
    return result;
  }

  // --- Step 2: OCR (with caching) ---
  let ocrResponse: GlmOcrResponse;
  let fromCache = false;
  let pdfBuffer: Buffer | undefined;

  if (options.useCache && !generatedNow) {
    const cached = getCachedOcr(scenario.id, pdfPath);
    if (cached) {
      ocrResponse = cached;
      fromCache = true;
    }
  }

  if (!fromCache) {
    try {
      pdfBuffer = fs.readFileSync(pdfPath);
      ocrResponse = await extractFromPdf(pdfBuffer, "application/pdf");
      saveCachedOcr(scenario.id, pdfPath, ocrResponse);
    } catch (err) {
      const result = errorScenarioResult(scenario.id);
      result.error = err instanceof Error ? err.message : String(err);
      result.failures.push({
        scenarioId: scenario.id,
        category: "pipeline_error",
        expected: "OCR extraction",
        actual: result.error,
        message: `OCR failed: ${result.error}`,
      });
      result.durationMs = Date.now() - startTime;
      return result;
    }
  }

  // Read buffer for vision NPI fallback if not already loaded (cached OCR path)
  if (!pdfBuffer && fs.existsSync(pdfPath)) {
    pdfBuffer = fs.readFileSync(pdfPath);
  }

  // --- Step 3: Route (always fresh — this is what we're evaluating) ---
  let action: RoutingAction = "flag_for_review";
  let reasons: string[] = [];
  let fields: Record<FieldName, string | number | null> = {
    customerName: null,
    referenceNumber: null,
    providerId: null,
    dateOfService: null,
    totalAmount: null,
  };
  let perFieldConfidence: Partial<Record<FieldName, ConfidenceLevel>> = {};

  try {
    const decision = await routeInvoice(ocrResponse!, pdfBuffer);
    action = decision.action;
    reasons = decision.reasons;
    fields = decision.fields;
    perFieldConfidence = decision.perFieldConfidence;
  } catch (err) {
    const result = errorScenarioResult(scenario.id);
    result.error = err instanceof Error ? err.message : String(err);
    result.failures.push({
      scenarioId: scenario.id,
      category: "pipeline_error",
      expected: "Routing decision",
      actual: result.error,
      message: `Routing failed: ${result.error}`,
    });
    result.durationMs = Date.now() - startTime;
    return result;
  }

  // --- Step 4: Compare to expected ---
  const fieldMatches: Partial<Record<FieldName, boolean>> = {};
  const confidenceMatches: Record<string, boolean> = {};

  if (!scenario.smokeTest) {
    // Field comparison
    for (const field of FIELD_NAMES) {
      const expected = scenario.expectedFields[field];
      const actual = fields[field];
      const matched = matchField(field, expected, actual);
      fieldMatches[field] = matched;

      if (!matched) {
        failures.push({
          scenarioId: scenario.id,
          category: "field_mismatch",
          field,
          expected,
          actual,
          message: `${field}: expected "${String(expected)}" got "${String(actual)}"`,
        });
      }
    }

    // Confidence comparison
    for (const field of FIELD_NAMES) {
      const expectedConf = scenario.expectedConfidence[field];
      if (expectedConf === undefined) continue; // no expectation

      const actualConf = perFieldConfidence[field];
      if (actualConf === undefined) continue; // no actual confidence (pipeline error path)

      const matched = matchConfidence(expectedConf, actualConf);
      confidenceMatches[field] = matched;

      if (!matched && !scenario.softConfidence) {
        failures.push({
          scenarioId: scenario.id,
          category: "confidence_mismatch",
          field,
          expected: expectedConf,
          actual: actualConf,
          message: `${field} confidence: expected "${expectedConf}" got "${actualConf}"`,
        });
      }
    }
  }

  // Action comparison (always checked, even for smoke tests)
  const actionMatch = action === scenario.expectedAction;
  if (!actionMatch) {
    failures.push({
      scenarioId: scenario.id,
      category: "action_mismatch",
      expected: scenario.expectedAction,
      actual: action,
      message: `action: expected "${scenario.expectedAction}" got "${action}"`,
    });
  }

  // Reason comparison
  const reasonsMatch =
    scenario.expectedReasons.length === 0 ||
    scenario.expectedReasons.every((expected) =>
      matchReason(expected, reasons),
    );
  if (!reasonsMatch) {
    // Find which expected reasons are missing
    for (const expected of scenario.expectedReasons) {
      if (!matchReason(expected, reasons)) {
        failures.push({
          scenarioId: scenario.id,
          category: "reason_missing",
          expected,
          actual: reasons,
          message: `expected reason "${expected}" not found in [${reasons.map((r) => `"${r}"`).join(", ")}]`,
        });
      }
    }
  }

  return {
    scenarioId: scenario.id,
    status: "completed",
    action,
    reasons,
    fields,
    perFieldConfidence,
    fieldMatches,
    confidenceMatches,
    actionMatch,
    reasonsMatch,
    failures,
    durationMs: Date.now() - startTime,
    fromCache,
  };
}

// ---------------------------------------------------------------------------
// Aggregate metrics
// ---------------------------------------------------------------------------

function aggregateMetrics(
  results: ScenarioResult[],
  dataset: EvalScenario[],
): {
  fieldAccuracy: number;
  perFieldAccuracy: Record<FieldName, number>;
  confidenceAccuracy: number;
  routingAccuracy: number;
  autoPostAccuracy: number;
} {
  // Filter out smoke tests AND skipped/error scenarios for accuracy calculations
  const scored = results.filter((r) => {
    if (r.status !== "completed") return false;
    const scenario = dataset.find((s) => s.id === r.scenarioId);
    return !scenario?.smokeTest;
  });

  const scenarios = scored.map(
    (r) => dataset.find((s) => s.id === r.scenarioId)!,
  );

  // Field accuracy
  let totalFieldChecks = 0;
  let correctFieldChecks = 0;
  const perFieldCorrect: Record<FieldName, number> = {
    customerName: 0,
    referenceNumber: 0,
    providerId: 0,
    dateOfService: 0,
    totalAmount: 0,
  };
  const perFieldTotal: Record<FieldName, number> = {
    customerName: 0,
    referenceNumber: 0,
    providerId: 0,
    dateOfService: 0,
    totalAmount: 0,
  };

  for (const result of scored) {
    for (const field of FIELD_NAMES) {
      if (result.fieldMatches[field] !== undefined) {
        totalFieldChecks++;
        perFieldTotal[field]++;
        if (result.fieldMatches[field]) {
          correctFieldChecks++;
          perFieldCorrect[field]++;
        }
      }
    }
  }

  const fieldAccuracy =
    totalFieldChecks > 0 ? correctFieldChecks / totalFieldChecks : 0;
  const perFieldAccuracy: Record<FieldName, number> = {} as Record<
    FieldName,
    number
  >;
  for (const field of FIELD_NAMES) {
    perFieldAccuracy[field] =
      perFieldTotal[field] > 0
        ? perFieldCorrect[field] / perFieldTotal[field]
        : 0;
  }

  // Confidence accuracy (only check non-soft scenarios with defined expectations)
  let totalConfChecks = 0;
  let correctConfChecks = 0;

  for (let i = 0; i < scored.length; i++) {
    const scenario = scenarios[i];
    if (scenario?.softConfidence) continue;

    for (const field of FIELD_NAMES) {
      if (scenario?.expectedConfidence[field] !== undefined) {
        totalConfChecks++;
        if (scored[i].confidenceMatches[field]) {
          correctConfChecks++;
        }
      }
    }
  }

  const confidenceAccuracy =
    totalConfChecks > 0 ? correctConfChecks / totalConfChecks : 1;

  // Routing accuracy (only completed scenarios, including smoke tests)
  const completed = results.filter((r) => r.status === "completed");
  const routingCorrect = completed.filter((r) => r.actionMatch).length;
  const routingAccuracy =
    completed.length > 0 ? routingCorrect / completed.length : 0;

  // Auto_post accuracy (only completed scenarios)
  const autoPostScenarios = completed.filter((r) => {
    const scenario = dataset.find((s) => s.id === r.scenarioId);
    return scenario?.expectedAction === "auto_post";
  });
  const autoPostCorrect = autoPostScenarios.filter((r) => r.actionMatch).length;
  const autoPostAccuracy =
    autoPostScenarios.length > 0
      ? autoPostCorrect / autoPostScenarios.length
      : 1;

  return {
    fieldAccuracy,
    perFieldAccuracy,
    confidenceAccuracy,
    routingAccuracy,
    autoPostAccuracy,
  };
}

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

function skippedScenarioResult(id: string): ScenarioResult {
  return {
    scenarioId: id,
    status: "skipped",
    action: "flag_for_review",
    reasons: [],
    fields: {
      customerName: null,
      referenceNumber: null,
      providerId: null,
      dateOfService: null,
      totalAmount: null,
    },
    perFieldConfidence: {},
    fieldMatches: {}, // empty — excluded from metrics
    confidenceMatches: {},
    actionMatch: false,
    reasonsMatch: false,
    failures: [],
    durationMs: 0,
    fromCache: false,
  };
}

function errorScenarioResult(id: string): ScenarioResult {
  return {
    scenarioId: id,
    status: "error",
    action: "flag_for_review",
    reasons: [],
    fields: {
      customerName: null,
      referenceNumber: null,
      providerId: null,
      dateOfService: null,
      totalAmount: null,
    },
    perFieldConfidence: {},
    fieldMatches: {}, // empty — excluded from metrics
    confidenceMatches: {},
    actionMatch: false,
    reasonsMatch: false,
    failures: [],
    durationMs: 0,
    fromCache: false,
  };
}

// ---------------------------------------------------------------------------
// Main eval runner
// ---------------------------------------------------------------------------

export async function runEval(options: EvalOptions): Promise<EvalResult> {
  const startTime = Date.now();
  const results: ScenarioResult[] = [];

  // Filter scenarios if --scenario flag provided
  const scenarios =
    options.scenarios && options.scenarios.length > 0
      ? GOLDEN_DATASET.filter((s) => options.scenarios!.includes(s.id))
      : GOLDEN_DATASET;

  for (const scenario of scenarios) {
    const result = await runScenario(scenario, options);
    results.push(result);
  }

  const metrics = aggregateMetrics(results, GOLDEN_DATASET);
  const suggestions = reflect(results);
  const allFailures = results.flatMap((r) => r.failures);

  return {
    timestamp: new Date().toISOString(),
    totalScenarios: results.length,
    fieldAccuracy: metrics.fieldAccuracy,
    perFieldAccuracy: metrics.perFieldAccuracy,
    confidenceAccuracy: metrics.confidenceAccuracy,
    routingAccuracy: metrics.routingAccuracy,
    autoPostAccuracy: metrics.autoPostAccuracy,
    results,
    failures: allFailures,
    suggestions,
    totalDurationMs: Date.now() - startTime,
  };
}
