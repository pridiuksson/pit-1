/**
 * Score Invoice — Process PDF invoices through the full extraction + routing pipeline.
 *
 * Usage:
 *   # Single invoice
 *   npx tsx .claude/skills/score-invoice/scripts/score-invoice.ts "tests/PDFs/easy invoice.pdf"
 *
 *   # All PDFs in a directory
 *   npx tsx .claude/skills/score-invoice/scripts/score-invoice.ts tests/PDFs/
 *
 *   # JSON output (for eval harness)
 *   npx tsx .claude/skills/score-invoice/scripts/score-invoice.ts "tests/PDFs/easy invoice.pdf" --json
 *
 *   # Summary mode (just action + reasons)
 *   npx tsx .claude/skills/score-invoice/scripts/score-invoice.ts tests/PDFs/ --summary
 */

import * as fs from "node:fs";
import * as path from "node:path";
import { config } from "dotenv";
import { extractFromPdf } from "../lib/extraction";
import { routeInvoice } from "../lib/routing";

config({ path: path.resolve(process.cwd(), ".env.local") });

// ---------------------------------------------------------------------------
// CLI argument parsing
// ---------------------------------------------------------------------------

interface CliArgs {
  target: string; // PDF path or directory
  json: boolean; // --json: machine-readable output
  summary: boolean; // --summary: just action + reasons
}

function parseArgs(argv: string[]): CliArgs {
  const args = argv.slice(2);
  if (args.length === 0) {
    console.error(
      "Usage: npx tsx .claude/skills/score-invoice/scripts/score-invoice.ts <pdf-path-or-dir> [--json] [--summary]",
    );
    process.exit(1);
  }

  return {
    target: args.find((a) => !a.startsWith("--")) || args[0],
    json: args.includes("--json"),
    summary: args.includes("--summary"),
  };
}

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------

interface ScoreResult {
  file: string;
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
  error?: string;
}

// ---------------------------------------------------------------------------
// Core scoring function — always fresh OCR, never cached
// ---------------------------------------------------------------------------

async function scorePdf(pdfPath: string): Promise<ScoreResult> {
  const fileName = path.basename(pdfPath);

  try {
    const fileBuffer = fs.readFileSync(pdfPath);
    const ext = pdfPath.split(".").pop()?.toLowerCase();
    const mimeMap: Record<string, string> = {
      pdf: "application/pdf",
      jpg: "image/jpeg",
      jpeg: "image/jpeg",
      png: "image/png",
    };
    const mime = mimeMap[ext || ""] || "application/octet-stream";

    const ocrJson = await extractFromPdf(fileBuffer, mime);
    const decision = await routeInvoice(ocrJson, fileBuffer);

    return {
      file: fileName,
      action: decision.action,
      reasons: decision.reasons,
      fields: decision.fields,
      perFieldConfidence: decision.perFieldConfidence,
    };
  } catch (err) {
    return {
      file: fileName,
      action: "flag_for_review",
      reasons: [
        `PIPELINE_ERROR: ${err instanceof Error ? err.message : String(err)}`,
      ],
      fields: {
        customerName: null,
        referenceNumber: null,
        providerId: null,
        dateOfService: null,
        totalAmount: null,
      },
      perFieldConfidence: {},
      error: err instanceof Error ? err.message : String(err),
    };
  }
}

// ---------------------------------------------------------------------------
// Formatters
// ---------------------------------------------------------------------------

function formatHuman(result: ScoreResult): string {
  const lines: string[] = [];
  const actionIcon = result.action === "auto_post" ? "✅" : "⚠️";
  const actionLabel =
    result.action === "auto_post" ? "AUTO-POST" : "FLAG FOR REVIEW";

  lines.push(`\n${"─".repeat(60)}`);
  lines.push(`📄 ${result.file}`);
  lines.push(`${"─".repeat(60)}`);
  lines.push(`${actionIcon} Action: ${actionLabel}`);

  if (result.reasons.length > 0) {
    lines.push(`📋 Reasons:`);
    for (const reason of result.reasons) {
      lines.push(`   • ${reason}`);
    }
  }

  lines.push(`\n📊 Extracted Fields:`);
  lines.push(
    `   customerName:    ${formatField(result.fields.customerName, result.perFieldConfidence.customerName)}`,
  );
  lines.push(
    `   referenceNumber: ${formatField(result.fields.referenceNumber, result.perFieldConfidence.referenceNumber)}`,
  );
  lines.push(
    `   providerId:      ${formatField(result.fields.providerId, result.perFieldConfidence.providerId)}`,
  );
  lines.push(
    `   dateOfService:   ${formatField(result.fields.dateOfService, result.perFieldConfidence.dateOfService)}`,
  );
  lines.push(
    `   totalAmount:     ${formatField(result.fields.totalAmount, result.perFieldConfidence.totalAmount)}`,
  );

  if (result.error) {
    lines.push(`\n❌ Pipeline Error: ${result.error}`);
  }

  return lines.join("\n");
}

function formatField(
  value: string | number | null,
  confidence?: "high" | "medium" | "low",
): string {
  const confIcon =
    confidence === "high"
      ? "🟢"
      : confidence === "medium"
        ? "🟡"
        : confidence === "low"
          ? "🔴"
          : "⚪";
  const display = value === null ? "(null)" : String(value);
  return `${confIcon} ${display}`;
}

function formatSummary(result: ScoreResult): string {
  const actionIcon = result.action === "auto_post" ? "✅" : "⚠️";
  const reasons =
    result.reasons.length > 0 ? ` — ${result.reasons.join(" | ")}` : "";
  return `${actionIcon} ${result.file}: ${result.action}${reasons}`;
}

function formatSummaryTable(results: ScoreResult[]): string {
  const lines: string[] = [];
  lines.push("");
  lines.push("## Summary");
  lines.push("");
  lines.push("| File | Action | Reasons |");
  lines.push("|------|--------|---------|");

  for (const r of results) {
    const action = r.action === "auto_post" ? "✅ auto_post" : "⚠️ review";
    const reasons = r.reasons.length > 0 ? r.reasons.join("; ") : "—";
    lines.push(`| ${r.file} | ${action} | ${reasons} |`);
  }

  const autoPostCount = results.filter((r) => r.action === "auto_post").length;
  const reviewCount = results.filter(
    (r) => r.action === "flag_for_review",
  ).length;
  lines.push("");
  lines.push(
    `**Total**: ${results.length} invoices — ${autoPostCount} auto-post, ${reviewCount} flag for review`,
  );

  return lines.join("\n");
}

// ---------------------------------------------------------------------------
// Main
// ---------------------------------------------------------------------------

async function main() {
  const args = parseArgs(process.argv);
  const targetPath = path.resolve(process.cwd(), args.target);

  if (!process.env.GLM_API_KEY) {
    console.error("❌ GLM_API_KEY not set. Add it to .env.local.");
    process.exit(1);
  }

  // Collect PDF paths
  const pdfPaths: string[] = [];
  if (fs.statSync(targetPath).isDirectory()) {
    const entries = fs.readdirSync(targetPath);
    for (const entry of entries) {
      if (entry.toLowerCase().endsWith(".pdf")) {
        pdfPaths.push(path.join(targetPath, entry));
      }
    }
    pdfPaths.sort();
    if (pdfPaths.length === 0) {
      console.error(`No PDF files found in ${targetPath}`);
      process.exit(1);
    }
  } else {
    if (!fs.existsSync(targetPath)) {
      console.error(`File not found: ${targetPath}`);
      process.exit(1);
    }
    pdfPaths.push(targetPath);
  }

  // Process each PDF
  const results: ScoreResult[] = [];

  if (!args.json && pdfPaths.length > 1) {
    console.log(`\n🔍 Processing ${pdfPaths.length} invoices...\n`);
  }

  for (const pdfPath of pdfPaths) {
    if (!args.json && !args.summary) {
      console.log(`Processing: ${path.basename(pdfPath)}...`);
    }
    const result = await scorePdf(pdfPath);
    results.push(result);
  }

  // Output results
  if (args.json) {
    const output =
      results.length === 1
        ? results[0]
        : {
            results,
            summary: {
              total: results.length,
              auto_post: results.filter((r) => r.action === "auto_post").length,
              flag_for_review: results.filter(
                (r) => r.action === "flag_for_review",
              ).length,
            },
          };
    console.log(JSON.stringify(output, null, 2));
  } else if (args.summary) {
    for (const result of results) {
      console.log(formatSummary(result));
    }
    if (results.length > 1) {
      console.log(formatSummaryTable(results));
    }
  } else {
    // Human-readable full output
    for (const result of results) {
      console.log(formatHuman(result));
    }
    if (results.length > 1) {
      console.log(formatSummaryTable(results));
    }
  }

  // Exit code: 0 if all auto_post, 1 if any flag_for_review
  const hasReview = results.some((r) => r.action === "flag_for_review");
  process.exit(hasReview ? 1 : 0);
}

main().catch((err) => {
  console.error("Fatal error:", err);
  process.exit(2);
});
