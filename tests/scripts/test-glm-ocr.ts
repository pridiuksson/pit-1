/**
 * GLM-OCR API probe — standalone, no src/lib imports.
 *
 * Usage:
 *   npx tsx tests/scripts/test-glm-ocr.ts "tests/PDFs/easy invoice.pdf"
 */
import * as fs from "node:fs";
import * as path from "node:path";
import { config } from "dotenv";

config({ path: path.resolve(process.cwd(), ".env.local") });

const GLM_OCR_ENDPOINT = "https://api.z.ai/api/paas/v4/layout_parsing";

interface GlmOcrResponse {
  md_results: string;
  layout_details: Array<
    Array<{
      bbox_2d: [number, number, number, number];
      content: string;
      index: number;
      label: "text" | "table" | "image";
      native_label: string;
    }>
  >;
  data_info: {
    num_pages: number;
    pages: Array<{ height: number; width: number }>;
  };
  usage: {
    completion_tokens: number;
    prompt_tokens: number;
    total_tokens: number;
  };
}

const MIME_MAP: Record<string, string> = {
  ".pdf": "application/pdf",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".png": "image/png",
  ".webp": "image/webp",
};

const JSON_OUT_DIR = path.resolve(process.cwd(), "tests/JSONs");

async function testGlmOcr(filePath: string) {
  const apiKey = process.env.GLM_API_KEY;
  if (!apiKey) {
    console.error("Error: GLM_API_KEY not set. Check .env.local");
    process.exit(1);
  }

  if (!fs.existsSync(filePath)) {
    console.error(`Error: File not found: ${filePath}`);
    process.exit(1);
  }

  const fileBuffer = fs.readFileSync(filePath);
  const ext = path.extname(filePath).toLowerCase();
  const mime = MIME_MAP[ext] || "application/octet-stream";
  const base64 = fileBuffer.toString("base64");

  console.log(`File: ${filePath}`);
  console.log(`Size: ${(fileBuffer.length / 1024).toFixed(1)} KB`);
  console.log(`MIME: ${mime}`);
  console.log("");

  const response = await fetch(GLM_OCR_ENDPOINT, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${apiKey}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({
      model: "glm-ocr",
      file: `data:${mime};base64,${base64}`,
    }),
  });

  console.log(`Response status: ${response.status}`);

  if (!response.ok) {
    const errorBody = await response.text();
    console.error(`Error: ${errorBody.substring(0, 500)}`);
    process.exit(1);
  }

  const data = (await response.json()) as GlmOcrResponse;

  console.log(`Page count: ${data.data_info?.num_pages ?? "unknown"}`);
  if (data.usage) {
    console.log(
      `Tokens: ${data.usage.prompt_tokens} prompt + ${data.usage.completion_tokens} completion = ${data.usage.total_tokens} total`,
    );
  }

  console.log("\n--- md_results preview (first 500 chars) ---");
  console.log((data.md_results || "").substring(0, 500));
  console.log(
    `\nTotal md_results length: ${(data.md_results || "").length} chars`,
  );

  console.log("\n--- Layout block summary ---");
  if (data.layout_details) {
    for (let pageIdx = 0; pageIdx < data.layout_details.length; pageIdx++) {
      const blocks = data.layout_details[pageIdx];
      console.log(`Page ${pageIdx}: ${blocks.length} blocks`);
      for (const block of blocks) {
        const content = block.content || "";
        const contentPreview =
          block.label === "image"
            ? "(no content)"
            : content.substring(0, 80).replace(/\n/g, " ");
        console.log(
          `  [${block.label}] (${block.native_label}) ${contentPreview}${content.length > 80 ? "..." : ""}`,
        );
      }
    }
  } else {
    console.log("No layout_details in response");
  }

  // Save JSON
  const baseName = path.basename(filePath, path.extname(filePath));
  const outPath = path.join(JSON_OUT_DIR, `${baseName}.json`);
  fs.writeFileSync(outPath, JSON.stringify(data, null, 2));
  console.log(`\n✅ Saved: ${outPath}`);
}

const filePath = process.argv[2];
if (!filePath) {
  console.error(
    'Usage: npx tsx tests/scripts/test-glm-ocr.ts <file-path>\nExample: npx tsx tests/scripts/test-glm-ocr.ts "tests/PDFs/easy invoice.pdf"',
  );
  process.exit(1);
}

testGlmOcr(filePath).catch((err) => {
  console.error("Fatal error:", err);
  process.exit(1);
});
