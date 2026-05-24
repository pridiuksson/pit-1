/**
 * Generate a PDF via CraftMyPDF API, download it, save to tests/PDFs/,
 * then run the full pipeline: OCR → LLM routing.
 *
 * Usage:
 *   npx tsx tests/scripts/generate-pdf.ts --template easy
 *   npx tsx tests/scripts/generate-pdf.ts --template complex
 *   npx tsx tests/scripts/generate-pdf.ts --template easy --skip-pipeline
 */
import * as fs from "node:fs";
import * as path from "node:path";
import { config } from "dotenv";

// Load env vars before anything else — static imports below
// will be hoisted, but tsx evaluates them sequentially in CJS mode.
// The routing module now uses lazy init for the LLM client.
config({ path: path.resolve(process.cwd(), ".env.local") });

import { extractFromPdf } from "../../src/lib/extraction";
import { routeInvoice } from "../../src/lib/routing";

// ---------------------------------------------------------------------------
// Config
// ---------------------------------------------------------------------------

const CRAFTMYPDF_API_KEY = process.env.CRAFTMYPDF;
const CRAFTMYPDF_API_URL = "https://api.craftmypdf.com/v1/create";

const TEMPLATES = {
  easy: {
    id: "27c77b235f2b4ee2",
    label: "easy",
  },
  complex: {
    id: "a1577b235f240492",
    label: "complex",
  },
  horrible: {
    id: "f7377b235f252398",
    label: "horrible",
  },
} as const;

type TemplateKey = keyof typeof TEMPLATES;

const PDF_OUT_DIR = path.resolve(process.cwd(), "tests/PDFs");
const JSON_OUT_DIR = path.resolve(process.cwd(), "tests/JSONs");

// ---------------------------------------------------------------------------
// Sample invoice data — realistic healthcare referral invoice
// ---------------------------------------------------------------------------

const SAMPLE_DATA = {
  customer_name: "HealthyCo Medical Group",
  reference_number: "REF-2024-00123",
  provider_id: "PROV-001",
  date_of_service: "2024-01-15",
  total_amount: 1250.0,
};

// ---------------------------------------------------------------------------
// Step 1: Generate PDF via CraftMyPDF API
// ---------------------------------------------------------------------------

interface CraftPdfResponse {
  file: string;
  transaction_ref: string;
  status: string;
  total_pages: number;
  file_size: number;
  template_id: string;
}

async function generatePdf(
  templateId: string,
  data: Record<string, unknown>,
  outputFile: string,
): Promise<CraftPdfResponse> {
  if (!CRAFTMYPDF_API_KEY) {
    throw new Error("CRAFTMYPDF env var not set. Check .env.local");
  }

  console.log(`\n📄 Step 1: Generating PDF via CraftMyPDF...`);
  console.log(`   Template: ${templateId}`);
  console.log(`   Data: ${JSON.stringify(data)}`);

  const response = await fetch(CRAFTMYPDF_API_URL, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "X-API-KEY": CRAFTMYPDF_API_KEY,
    },
    body: JSON.stringify({
      template_id: templateId,
      export_type: "json",
      expiration: 10,
      output_file: outputFile,
      data: JSON.stringify(data),
    }),
  });

  if (!response.ok) {
    const errorBody = await response.text();
    throw new Error(
      `CraftMyPDF API failed (${response.status}): ${errorBody.substring(0, 500)}`,
    );
  }

  const result = (await response.json()) as CraftPdfResponse;

  if (result.status !== "success") {
    throw new Error(`CraftMyPDF generation failed: ${JSON.stringify(result)}`);
  }

  console.log(
    `   ✅ PDF generated (${(result.file_size / 1024).toFixed(1)} KB, ${result.total_pages} page(s))`,
  );
  console.log(`   Transaction: ${result.transaction_ref}`);

  return result;
}

// ---------------------------------------------------------------------------
// Step 2: Download PDF from CDN
// ---------------------------------------------------------------------------

async function downloadPdf(url: string, outputPath: string): Promise<Buffer> {
  console.log(`\n⬇️  Step 2: Downloading PDF...`);

  const response = await fetch(url);

  if (!response.ok) {
    throw new Error(`Failed to download PDF (${response.status})`);
  }

  const arrayBuffer = await response.arrayBuffer();
  const buffer = Buffer.from(arrayBuffer);

  fs.writeFileSync(outputPath, buffer);
  console.log(
    `   ✅ Saved: ${outputPath} (${(buffer.length / 1024).toFixed(1)} KB)`,
  );

  return buffer;
}

// ---------------------------------------------------------------------------
// Step 3: OCR Extraction (GLM-OCR)
// ---------------------------------------------------------------------------

async function runOcr(fileBuffer: Buffer, label: string) {
  console.log(`\n🔍 Step 3: Running GLM-OCR extraction...`);

  const result = await extractFromPdf(fileBuffer, "application/pdf");

  console.log(`   Pages: ${result.data_info.num_pages}`);
  console.log(`   Tokens: ${result.usage.total_tokens}`);
  console.log(`   md_results (${result.md_results.length} chars):`);
  console.log(
    "   " + result.md_results.substring(0, 300).replace(/\n/g, "\n   "),
  );

  // Save OCR JSON
  const outPath = path.join(JSON_OUT_DIR, `${label}.json`);
  fs.writeFileSync(outPath, JSON.stringify(result, null, 2));
  console.log(`   ✅ OCR JSON saved: ${outPath}`);

  return result;
}

// ---------------------------------------------------------------------------
// Step 4: LLM Routing / Extraction
// ---------------------------------------------------------------------------

async function runRouting(ocrJson: Awaited<ReturnType<typeof runOcr>>) {
  console.log(`\n\ud83e\udd16 Step 4: Running LLM routing/extraction...`);

  const decision = await routeInvoice(ocrJson);

  console.log(`\n   ── Extraction Results ──`);
  console.log(
    `   Customer Name:   ${decision.fields.customerName ?? "(null)"}`,
  );
  console.log(
    `   Reference #:     ${decision.fields.referenceNumber ?? "(null)"}`,
  );
  console.log(`   Provider ID:     ${decision.fields.providerId ?? "(null)"}`);
  console.log(
    `   Date of Service: ${decision.fields.dateOfService ?? "(null)"}`,
  );
  console.log(`   Total Amount:    ${decision.fields.totalAmount ?? "(null)"}`);

  console.log(`\n   ── Per-Field Confidence ──`);
  for (const [field, conf] of Object.entries(decision.perFieldConfidence)) {
    const icon = conf === "high" ? "🟢" : conf === "medium" ? "🟡" : "🔴";
    console.log(`   ${icon} ${field}: ${conf}`);
  }

  console.log(`\n   ── Routing Decision ──`);
  const actionIcon = decision.action === "auto_post" ? "✅" : "⚠️";
  console.log(`   ${actionIcon} Action: ${decision.action}`);
  if (decision.reasons.length > 0) {
    console.log(`   Reasons:`);
    for (const reason of decision.reasons) {
      console.log(`     • ${reason}`);
    }
  }

  return decision;
}

// ---------------------------------------------------------------------------
// Main
// ---------------------------------------------------------------------------

async function main() {
  const args = process.argv.slice(2);
  const templateFlag = args.find((a) => a.startsWith("--template"));
  const rawTemplate = templateFlag?.split("=")[1] ?? "easy";
  const templateKey: TemplateKey =
    rawTemplate in TEMPLATES ? (rawTemplate as TemplateKey) : "easy";
  const skipPipeline = args.includes("--skip-pipeline");

  const template = TEMPLATES[templateKey];
  const timestamp = new Date()
    .toISOString()
    .replace(/[:.]/g, "-")
    .substring(0, 19);
  const outputFilename = `${template.label} invoice ${timestamp}.pdf`;
  const outputPath = path.join(PDF_OUT_DIR, outputFilename);

  // Ensure output dirs exist
  fs.mkdirSync(PDF_OUT_DIR, { recursive: true });
  fs.mkdirSync(JSON_OUT_DIR, { recursive: true });

  console.log(`════════════════════════════════════════════`);
  console.log(`  CraftMyPDF → Full Pipeline`);
  console.log(`  Template: ${templateKey} (${template.id})`);
  console.log(`════════════════════════════════════════════`);

  // Step 1: Generate PDF
  const pdfResult = await generatePdf(template.id, SAMPLE_DATA, outputFilename);

  // Step 2: Download PDF
  const fileBuffer = await downloadPdf(pdfResult.file, outputPath);

  if (skipPipeline) {
    console.log(`\n⏭️  Skipping pipeline (--skip-pipeline flag)`);
    console.log(`\nPDF saved to: ${outputPath}`);
    return;
  }

  // Step 3: OCR
  const ocrResult = await runOcr(
    fileBuffer,
    `${template.label} invoice ${timestamp}`,
  );

  // Step 4: Routing
  const decision = await runRouting(ocrResult);

  console.log(`\n════════════════════════════════════════════`);
  console.log(`  Pipeline complete!`);
  console.log(`  PDF:  ${outputPath}`);
  console.log(
    `  JSON: ${path.join(JSON_OUT_DIR, `${template.label} invoice ${timestamp}.json`)}`,
  );
  console.log(`  Action: ${decision.action}`);
  console.log(`════════════════════════════════════════════\n`);
}

main().catch((err) => {
  console.error("Fatal error:", err);
  process.exit(1);
});
