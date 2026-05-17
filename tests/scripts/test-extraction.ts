/**
 * Test: upload PDF → call GLM-OCR → validate response shape → save JSON.
 *
 * Usage:
 *   npx tsx tests/scripts/test-extraction.ts "tests/PDFs/easy invoice.pdf"
 */
import * as fs from "node:fs";
import * as path from "node:path";
import { config } from "dotenv";
import { extractFromPdf } from "../../src/lib/extraction";

config({ path: path.resolve(process.cwd(), ".env.local") });

const JSON_OUT_DIR = path.resolve(process.cwd(), "tests/JSONs");

async function main() {
  const filePath = process.argv[2];
  if (!filePath) {
    console.error(
      "Usage: npx tsx tests/scripts/test-extraction.ts <file-path>",
    );
    process.exit(1);
  }

  if (!fs.existsSync(filePath)) {
    console.error(`File not found: ${filePath}`);
    process.exit(1);
  }

  const fileBuffer = fs.readFileSync(filePath);
  const ext = filePath.split(".").pop()?.toLowerCase();
  const mimeMap: Record<string, string> = {
    pdf: "application/pdf",
    jpg: "image/jpeg",
    jpeg: "image/jpeg",
    png: "image/png",
  };
  const mime = mimeMap[ext || ""] || "application/octet-stream";

  console.log(
    `File: ${filePath} (${(fileBuffer.length / 1024).toFixed(1)} KB, ${mime})\n`,
  );

  const result = await extractFromPdf(fileBuffer, mime);

  console.log(`Pages:  ${result.data_info.num_pages}`);
  console.log(`Tokens: ${result.usage.total_tokens}`);
  console.log(`\nmd_results (${result.md_results.length} chars):`);
  console.log(result.md_results.substring(0, 500));

  console.log(`\nlayout_details:`);
  for (let i = 0; i < result.layout_details.length; i++) {
    const blocks = result.layout_details[i];
    console.log(`  Page ${i}: ${blocks.length} blocks`);
    for (const block of blocks) {
      const preview =
        block.label === "image"
          ? "(image)"
          : (block.content ?? "").substring(0, 80).replace(/\n/g, " ");
      console.log(`    [${block.label}] ${preview}`);
    }
  }

  // Save JSON
  const baseName = path.basename(filePath, path.extname(filePath));
  const outPath = path.join(JSON_OUT_DIR, `${baseName}.json`);
  fs.writeFileSync(outPath, JSON.stringify(result, null, 2));
  console.log(`\n✅ Saved: ${outPath}`);
}

main().catch(console.error);
