/**
 * Generate a PDF invoice via CraftMyPDF API and save it to tests/PDFs/.
 *
 * This is a pure PDF generation script — no OCR, no routing, no pipeline.
 * It takes a template key, optional JSON data override, and an output filename.
 *
 * Usage:
 *   npx tsx .claude/skills/generate-pdf/scripts/generate.ts --template easy
 *   npx tsx .claude/skills/generate-pdf/scripts/generate.ts --template complex --output my_invoice.pdf
 *   npx tsx .claude/skills/generate-pdf/scripts/generate.ts --template easy --data '{"gross_total":20000,"currency":"EUR"}'
 *   npx tsx .claude/skills/generate-pdf/scripts/generate.ts --template horrible --data-file ./my_data.json
 *   npx tsx .claude/skills/generate-pdf/scripts/generate.ts --template easy --sample
 *   npx tsx .claude/skills/generate-pdf/scripts/generate.ts --list
 *
 * Flags:
 *   --template <key>     Template key: easy, complex, horrible (required unless --list)
 *   --data <json>        JSON string to merge over sample data (shallow merge for top-level, deep for items)
 *   --data-file <path>   Path to a JSON file (alternative to --data, useful for complex nested data)
 *   --output <filename>  Output filename (default: auto-generated from template + timestamp)
 *   --sample             Use sample data only (ignore any --data/--data-file)
 *   --list               List available templates and exit
 *   --dry-run            Print the request payload without calling the API
 */
import * as fs from "node:fs";
import * as path from "node:path";
import { config } from "dotenv";

// Load env vars from .env.local (relative to project root)
config({ path: path.resolve(process.cwd(), ".env.local") });

import { TEMPLATES, TEMPLATE_IDS, getTemplate } from "./templates";

// ---------------------------------------------------------------------------
// Config
// ---------------------------------------------------------------------------

const CRAFTMYPDF_API_KEY = process.env.CRAFTMYPDF;
const CRAFTMYPDF_API_URL = "https://api.craftmypdf.com/v1/create";
const PDF_OUT_DIR = path.resolve(process.cwd(), "tests/PDFs");

// ---------------------------------------------------------------------------
// Deep merge utility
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

// ---------------------------------------------------------------------------
// CLI argument parsing
// ---------------------------------------------------------------------------

function parseArgs(): {
  templateKey: string | null;
  dataJson: string | null;
  dataFile: string | null;
  output: string | null;
  sample: boolean;
  list: boolean;
  dryRun: boolean;
} {
  const args = process.argv.slice(2);
  const getFlagValue = (flag: string): string | null => {
    const idx = args.findIndex((a) => a === flag || a.startsWith(flag + "="));
    if (idx === -1) return null;
    const eq = args[idx].indexOf("=");
    if (eq !== -1) return args[idx].substring(eq + 1);
    return args[idx + 1] ?? null;
  };

  return {
    templateKey: getFlagValue("--template"),
    dataJson: getFlagValue("--data"),
    dataFile: getFlagValue("--data-file"),
    output: getFlagValue("--output"),
    sample: args.includes("--sample"),
    list: args.includes("--list"),
    dryRun: args.includes("--dry-run"),
  };
}

// ---------------------------------------------------------------------------
// API call
// ---------------------------------------------------------------------------

interface CraftPdfResponse {
  file: string;
  transaction_ref: string;
  status: string;
  total_pages: number;
  file_size: number;
  template_id: string;
}

async function callCraftMyPDF(
  templateId: string,
  data: Record<string, unknown>,
  outputFile: string,
): Promise<CraftPdfResponse> {
  if (!CRAFTMYPDF_API_KEY) {
    throw new Error(
      "CRAFTMYPDF env var not set. Add it to .env.local in the project root.",
    );
  }

  const payload = {
    template_id: templateId,
    export_type: "json",
    expiration: 10,
    output_file: outputFile,
    data: JSON.stringify(data), // double-stringified!
  };

  const response = await fetch(CRAFTMYPDF_API_URL, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "X-API-KEY": CRAFTMYPDF_API_KEY,
    },
    body: JSON.stringify(payload),
  });

  if (!response.ok) {
    const errorBody = await response.text();
    throw new Error(
      `CraftMyPDF API failed (${response.status}): ${errorBody.substring(0, 500)}`,
    );
  }

  const result = (await response.json()) as CraftPdfResponse;

  if (result.status !== "success") {
    throw new Error(
      `CraftMyPDF generation failed: ${JSON.stringify(result)}`,
    );
  }

  return result;
}

async function downloadPdf(url: string, outputPath: string): Promise<number> {
  const response = await fetch(url);
  if (!response.ok) {
    throw new Error(`Failed to download PDF (${response.status})`);
  }
  const arrayBuffer = await response.arrayBuffer();
  const buffer = Buffer.from(arrayBuffer);
  fs.writeFileSync(outputPath, buffer);
  return buffer.length;
}

// ---------------------------------------------------------------------------
// Main
// ---------------------------------------------------------------------------

async function main() {
  const flags = parseArgs();

  // --list: show templates and exit
  if (flags.list) {
    console.log("Available templates:\n");
    for (const key of TEMPLATE_IDS) {
      const t = getTemplate(key)!;
      console.log(`  ${key} (${t.id})`);
      console.log(`    ${t.description}`);
      console.log(`    Fields: ${Object.keys(t.fields).join(", ")}`);
      console.log();
    }
    return;
  }

  // Validate --template
  if (!flags.templateKey) {
    console.error(
      "Error: --template is required (use --list to see options)",
    );
    process.exit(1);
  }

  const template = getTemplate(flags.templateKey);
  if (!template) {
    console.error(
      `Error: unknown template "${flags.templateKey}". Available: ${TEMPLATE_IDS.join(", ")}`,
    );
    process.exit(1);
  }

  // Build data: start from sample, merge overrides
  let data: Record<string, unknown> = { ...template.sampleData };

  if (!flags.sample) {
    // --data-file takes precedence over --data
    if (flags.dataFile) {
      const resolvedPath = path.resolve(process.cwd(), flags.dataFile);
      if (!fs.existsSync(resolvedPath)) {
        console.error(`Error: data file not found: ${resolvedPath}`);
        process.exit(1);
      }
      const fileData = JSON.parse(fs.readFileSync(resolvedPath, "utf-8"));
      data = deepMerge(data, fileData);
    } else if (flags.dataJson) {
      const overrideData = JSON.parse(flags.dataJson);
      data = deepMerge(data, overrideData);
    }
  }

  // Build output filename
  const timestamp = new Date()
    .toISOString()
    .replace(/[:.]/g, "-")
    .substring(0, 19);
  const outputFilename =
    flags.output ?? `${template.label}_invoice_${timestamp}.pdf`;

  // Ensure output dir exists
  fs.mkdirSync(PDF_OUT_DIR, { recursive: true });
  const outputPath = path.join(PDF_OUT_DIR, outputFilename);

  // --dry-run: print payload and exit
  if (flags.dryRun) {
    console.log("=== Dry Run ===");
    console.log(`Template: ${flags.templateKey} (${template.id})`);
    console.log(`Output:   ${outputPath}`);
    console.log(`Data:`);
    console.log(JSON.stringify(data, null, 2));
    return;
  }

  // Generate PDF
  console.log(`Generating PDF...`);
  console.log(`  Template: ${flags.templateKey} (${template.id})`);
  console.log(`  Data: ${JSON.stringify(data).substring(0, 200)}${JSON.stringify(data).length > 200 ? "..." : ""}`);

  const result = await callCraftMyPDF(template.id, data, outputFilename);

  console.log(
    `  API response: ${result.status} (${(result.file_size / 1024).toFixed(1)} KB, ${result.total_pages} page(s))`,
  );

  // Download
  const bytesWritten = await downloadPdf(result.file, outputPath);
  console.log(
    `  Saved: ${outputPath} (${(bytesWritten / 1024).toFixed(1)} KB)`,
  );
}

main().catch((err) => {
  console.error("Error:", err.message ?? err);
  process.exit(1);
});
