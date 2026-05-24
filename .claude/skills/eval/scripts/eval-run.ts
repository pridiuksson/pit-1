/**
 * Eval CLI runner — orchestrates the full eval pipeline.
 *
 * Usage:
 *   # Full eval: generate PDFs, score, compare, reflect
 *   source .env.local; export GLM_API_KEY; npx tsx .claude/skills/eval/scripts/eval-run.ts
 *
 *   # Skip PDF generation (use existing files)
 *   source .env.local; export GLM_API_KEY; npx tsx .claude/skills/eval/scripts/eval-run.ts --skip-gen
 *
 *   # Force regenerate PDFs
 *   source .env.local; export GLM_API_KEY; npx tsx .claude/skills/eval/scripts/eval-run.ts --regenerate
 *
 *   # No OCR caching (always fresh OCR)
 *   source .env.local; export GLM_API_KEY; npx tsx .claude/skills/eval/scripts/eval-run.ts --no-cache
 *
 *   # JSON output (machine-readable)
 *   source .env.local; export GLM_API_KEY; npx tsx .claude/skills/eval/scripts/eval-run.ts --json
 *
 * Exit codes: 0 = all routing correct, 1 = any routing failure, 2 = fatal error
 */
import * as path from "node:path";
import { config } from "dotenv";

config({ path: path.resolve(process.cwd(), ".env.local") });

import { runEval } from "../lib/harness";
import type {
  EvalOptions,
  EvalResult,
  ScenarioResult,
  EvalFailure,
} from "../lib/types";

// ---------------------------------------------------------------------------
// CLI argument parsing
// ---------------------------------------------------------------------------

function parseArgs(): EvalOptions & { json: boolean; calibrate: boolean } {
  const args = process.argv.slice(2);
  const getFlagValue = (flag: string): string | null => {
    const idx = args.findIndex((a) => a === flag || a.startsWith(flag + "="));
    if (idx === -1) return null;
    const eq = args[idx].indexOf("=");
    if (eq !== -1) return args[idx].substring(eq + 1);
    return args[idx + 1] ?? null;
  };

  // Parse --scenario flag (comma-separated IDs)
  const scenarioArg = getFlagValue("--scenario");
  const scenarios = scenarioArg
    ? scenarioArg.split(",").map((s) => s.trim())
    : undefined;

  return {
    skipGeneration: args.includes("--skip-gen"),
    regenerate: args.includes("--regenerate"),
    useCache: !args.includes("--no-cache"),
    includeSmokeTests: true,
    timeoutMs: 120_000,
    json: args.includes("--json"),
    scenarios,
    calibrate: args.includes("--calibrate"),
  };
}

// ---------------------------------------------------------------------------
// Formatters
// ---------------------------------------------------------------------------

function formatHuman(evalResult: EvalResult): string {
  const lines: string[] = [];
  const {
    timestamp,
    totalScenarios,
    fieldAccuracy,
    perFieldAccuracy,
    confidenceAccuracy,
    routingAccuracy,
    autoPostAccuracy,
    results,
    suggestions,
  } = evalResult;

  lines.push("");
  lines.push("═".repeat(72));
  lines.push(`EVAL RESULTS — ${totalScenarios} scenarios — ${timestamp}`);
  lines.push("═".repeat(72));

  // Summary metrics
  lines.push("");
  lines.push("## Metrics");
  lines.push("");
  lines.push(`  Field accuracy:     ${(fieldAccuracy * 100).toFixed(1)}%`);
  lines.push(
    `  Confidence accuracy: ${(confidenceAccuracy * 100).toFixed(1)}%`,
  );
  lines.push(`  Routing accuracy:   ${(routingAccuracy * 100).toFixed(1)}%`);
  lines.push(`  Auto_post accuracy: ${(autoPostAccuracy * 100).toFixed(1)}%`);

  // Per-field accuracy
  lines.push("");
  lines.push("## Per-Field Accuracy");
  lines.push("");
  for (const [field, acc] of Object.entries(perFieldAccuracy)) {
    const pct = (acc * 100).toFixed(1);
    const bar = "█".repeat(Math.round(acc * 20));
    const empty = "░".repeat(20 - Math.round(acc * 20));
    lines.push(`  ${field.padEnd(18)} ${pct.padStart(6)}% ${bar}${empty}`);
  }

  // Per-scenario results
  lines.push("");
  lines.push("## Scenario Results");
  lines.push("");
  lines.push("| # | Scenario | Action | Fields | Routing | Reasons | Time |");
  lines.push("|---|----------|--------|--------|---------|---------|------|");

  for (let i = 0; i < results.length; i++) {
    const r = results[i];

    // Skipped/error scenarios
    if (r.status === "skipped") {
      lines.push(
        `| ${(i + 1).toString().padStart(2)} | ${r.scenarioId.padEnd(35)} | ⏭️ SKIPPED |   — |       — |       — |   — |`,
      );
      continue;
    }
    if (r.status === "error") {
      lines.push(
        `| ${(i + 1).toString().padStart(2)} | ${r.scenarioId.padEnd(35)} | ⚠️ ERROR  |   — |       — |       — |   — |`,
      );
      continue;
    }

    const actionIcon = r.actionMatch ? "✅" : "❌";
    const fieldOk = Object.values(r.fieldMatches).filter(Boolean).length;
    const fieldTotal = Object.keys(r.fieldMatches).length;
    const fieldStr = fieldTotal > 0 ? `${fieldOk}/${fieldTotal}` : "—";
    const routingStr = r.actionMatch ? "✅" : "❌";
    const reasonsStr = r.reasonsMatch ? "✅" : "❌";
    const timeStr = `${(r.durationMs / 1000).toFixed(1)}s`;
    const cacheTag = r.fromCache ? " 📦" : "";

    lines.push(
      `| ${(i + 1).toString().padStart(2)} | ${r.scenarioId.padEnd(35)} | ${actionIcon} ${r.action}${cacheTag} | ${fieldStr.padStart(5)} | ${routingStr.padStart(7)} | ${reasonsStr.padStart(7)} | ${timeStr} |`,
    );
  }

  // Failure details
  const allFailures = evalResult.failures;
  if (allFailures.length > 0) {
    lines.push("");
    lines.push("## Failures");
    lines.push("");

    // Group by scenario
    const byScenario = new Map<string, EvalFailure[]>();
    for (const f of allFailures) {
      const existing = byScenario.get(f.scenarioId) || [];
      existing.push(f);
      byScenario.set(f.scenarioId, existing);
    }

    for (const [scenarioId, failures] of byScenario) {
      lines.push(`  📄 ${scenarioId}`);
      for (const f of failures) {
        const catIcon =
          f.category === "action_mismatch"
            ? "🔴"
            : f.category === "field_mismatch"
              ? "🟡"
              : f.category === "confidence_mismatch"
                ? "🟠"
                : f.category === "reason_missing"
                  ? "🔵"
                  : "⚫";
        lines.push(`    ${catIcon} ${f.message}`);
      }
      lines.push("");
    }
  }

  // Skipped/error summary
  const skipped = results.filter((r) => r.status === "skipped");
  const errors = results.filter((r) => r.status === "error");
  if (skipped.length > 0 || errors.length > 0) {
    lines.push("");
    lines.push("## Status");
    lines.push("");
    const completed = results.filter((r) => r.status === "completed");
    lines.push(
      `  Completed: ${completed.length} | Skipped: ${skipped.length} | Errors: ${errors.length}`,
    );
    if (skipped.length > 0) {
      lines.push(
        `  Skipped (no PDF): ${skipped.map((r) => r.scenarioId).join(", ")}`,
      );
    }
    if (errors.length > 0) {
      lines.push(`  Errors: ${errors.map((r) => r.scenarioId).join(", ")}`);
    }
  }

  // Improvement suggestions
  if (suggestions.length > 0) {
    lines.push("## Improvement Suggestions");
    lines.push("");

    for (const s of suggestions) {
      const sevIcon =
        s.severity === "high" ? "🔴" : s.severity === "medium" ? "🟡" : "🟢";
      lines.push(`  ${sevIcon} [${s.category}] ${s.message}`);
      lines.push(`     Affected: ${s.affectedScenarios.join(", ")}`);
      if (s.evidence) {
        lines.push(`     Evidence: ${s.evidence}`);
      }
      lines.push("");
    }
  }

  // Footer
  const totalDurationSec = (evalResult.totalDurationMs / 1000).toFixed(1);
  const overallPass = routingAccuracy === 1 && autoPostAccuracy === 1;

  lines.push("═".repeat(72));
  lines.push(
    `${overallPass ? "✅" : "⚠️"} DONE — ` +
      `Field: ${(fieldAccuracy * 100).toFixed(0)}% | ` +
      `Confidence: ${(confidenceAccuracy * 100).toFixed(0)}% | ` +
      `Routing: ${(routingAccuracy * 100).toFixed(0)}% | ` +
      `Auto_post: ${(autoPostAccuracy * 100).toFixed(0)}% | ` +
      `Time: ${totalDurationSec}s`,
  );
  lines.push("═".repeat(72));
  lines.push("");

  return lines.join("\n");
}

// ---------------------------------------------------------------------------
// Calibration output (expected vs actual for ground truth review)
// ---------------------------------------------------------------------------

function formatCalibration(evalResult: EvalResult): string {
  const lines: string[] = [];
  const completed = evalResult.results.filter((r) => r.status === "completed");

  lines.push("");
  lines.push("═".repeat(72));
  lines.push("CALIBRATION — Proposed Ground Truth");
  lines.push("═".repeat(72));
  lines.push("");
  lines.push(
    "Review the actual values below. Copy what you accept into dataset.ts.",
  );
  lines.push("");

  for (const r of completed) {
    lines.push(`── ${r.scenarioId} ──`);

    // Build expected vs actual table
    const fields: Array<{
      name: string;
      expected: string;
      actual: string;
      match: boolean;
    }> = [];

    // We need the expected fields from the dataset — use the result's failures to infer
    // Actually, we have the actual fields in r.fields. Let's output them directly.
    for (const [field, value] of Object.entries(r.fields)) {
      const match = r.fieldMatches[field as keyof typeof r.fieldMatches];
      fields.push({
        name: field,
        expected: "(see dataset.ts)", // We don't have the scenario object here
        actual: value === null ? "null" : String(value),
        match: match ?? true,
      });
    }

    lines.push("  Fields (actual values from pipeline):");
    for (const f of fields) {
      const icon = f.match ? "✅" : "🔴";
      lines.push(`    ${icon} ${f.name.padEnd(18)} ${f.actual}`);
    }

    lines.push(`  Action: ${r.action}`);
    if (r.reasons.length > 0) {
      lines.push(`  Reasons: ${r.reasons.join("; ")}`);
    }
    lines.push("");
  }

  // Ground truth suggestions from reflect
  const gtSuggestions = evalResult.suggestions.filter(
    (s) => s.category === "ground_truth",
  );
  if (gtSuggestions.length > 0) {
    lines.push("── Ground Truth Suggestions ──");
    for (const s of gtSuggestions) {
      lines.push(`  🟡 ${s.message}`);
    }
    lines.push("");
  }

  // Machine-readable JSON block for easy copy-paste
  lines.push("── JSON (copy into dataset.ts expectedFields) ──");
  lines.push("");
  for (const r of completed) {
    lines.push(`  // ${r.scenarioId}`);
    const jsonFields: Record<string, unknown> = {};
    for (const [field, value] of Object.entries(r.fields)) {
      jsonFields[field] = value;
    }
    lines.push(
      `  ${JSON.stringify({ id: r.scenarioId, actualFields: jsonFields })},`,
    );
  }
  lines.push("");
  lines.push("═".repeat(72));

  return lines.join("\n");
}

// ---------------------------------------------------------------------------
// Main
// ---------------------------------------------------------------------------

async function main() {
  const options = parseArgs();

  if (!process.env.GLM_API_KEY) {
    console.error("❌ GLM_API_KEY not set. Add it to .env.local.");
    process.exit(2);
  }

  console.log("🔍 Running eval harness...\n");

  try {
    const result = await runEval(options);

    if (options.json) {
      console.log(JSON.stringify(result, null, 2));
    } else {
      console.log(formatHuman(result));
    }

    // --calibrate: output proposed ground truth for human review
    if (options.calibrate) {
      console.log(formatCalibration(result));
    }

    // Exit code: 0 if all completed routing correct, 1 otherwise
    // (skipped/error scenarios don't count as routing failures)
    const completed = result.results.filter((r) => r.status === "completed");
    const hasRoutingFailure = completed.some((r) => !r.actionMatch);
    process.exit(hasRoutingFailure ? 1 : 0);
  } catch (err) {
    console.error("Fatal error:", err instanceof Error ? err.message : err);
    process.exit(2);
  }
}

main();
