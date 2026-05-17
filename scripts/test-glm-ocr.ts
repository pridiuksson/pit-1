import * as fs from "node:fs";
import * as path from "node:path";

const GLM_OCR_ENDPOINT = "https://api.z.ai/api/paas/v4/layout_parsing";
const API_KEY = process.env.GLM_API_KEY;

async function testOcr(imagePath: string) {
  if (!API_KEY) {
    console.error("Set GLM_API_KEY environment variable");
    process.exit(1);
  }

  if (!fs.existsSync(imagePath)) {
    console.error(`File not found: ${imagePath}`);
    process.exit(1);
  }

  const imageBuffer = fs.readFileSync(imagePath);
  const base64 = imageBuffer.toString("base64");
  const ext = path.extname(imagePath).toLowerCase();
  const mimeType =
    ext === ".png"
      ? "image/png"
      : ext === ".webp"
        ? "image/webp"
        : "image/jpeg";

  console.log(`Testing GLM-OCR on: ${imagePath}`);
  console.log(`Image size: ${(imageBuffer.length / 1024).toFixed(1)} KB`);
  console.log(`MIME type: ${mimeType}\n`);

  // Try raw base64 first, then data URI if that fails
  const payloads = [
    {
      label: "raw base64 (file field)",
      body: { model: "glm-ocr", file: base64 },
    },
    {
      label: "data URI (file field)",
      body: { model: "glm-ocr", file: `data:${mimeType};base64,${base64}` },
    },
    {
      label: "raw base64 (image field)",
      body: { model: "glm-ocr", image: base64 },
    },
  ];

  for (const { label, body } of payloads) {
    console.log(`\n${"=".repeat(60)}`);
    console.log(`Trying: ${label}`);
    console.log(`${"=".repeat(60)}\n`);

    const response = await fetch(GLM_OCR_ENDPOINT, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${API_KEY}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify(body),
    });

    console.log("Response status:", response.status);

    if (!response.ok) {
      const text = await response.text();
      console.error("Error response:", text.substring(0, 500));
      continue; // Try next payload
    }

    const data = await response.json();

    // Full response dump
    console.log("Response keys:", Object.keys(data));
    console.log("\nFull JSON (first 3000 chars):");
    const jsonStr = JSON.stringify(data, null, 2);
    console.log(jsonStr.substring(0, 3000));

    // Shape analysis — layout_parsing likely returns structured blocks
    console.log("\n--- Response shape analysis ---");
    console.log(
      "data.result:",
      typeof data.result,
      data.result
        ? typeof data.result === "object"
          ? Object.keys(data.result)
          : String(data.result).substring(0, 100)
        : "N/A",
    );
    console.log(
      "data.data:",
      typeof data.data,
      data.data
        ? typeof data.data === "object" && data.data !== null
          ? Object.keys(data.data as object)
          : typeof data.data
        : "N/A",
    );
    console.log(
      "data.blocks:",
      Array.isArray(data.blocks)
        ? `array[${data.blocks.length}]`
        : typeof data.blocks,
    );
    console.log("data.content:", typeof data.content);

    // Try to extract text from known shapes
    const rawText =
      data.result?.text ||
      data.data?.text ||
      data.text ||
      data.content ||
      (Array.isArray(data.result?.blocks)
        ? data.result.blocks
            .map((b: Record<string, unknown>) => b.text || b.content || "")
            .filter(Boolean)
            .join("\n")
        : null) ||
      (Array.isArray(data.blocks)
        ? data.blocks
            .map((b: Record<string, unknown>) => b.text || b.content || "")
            .filter(Boolean)
            .join("\n")
        : null) ||
      (Array.isArray(data.data?.blocks)
        ? data.data.blocks
            .map((b: Record<string, unknown>) => b.text || b.content || "")
            .filter(Boolean)
            .join("\n")
        : null);

    if (rawText && rawText.trim().length > 0) {
      console.log("\n✅ Extracted text preview:");
      console.log(rawText.substring(0, 500));
      console.log(`\nTotal text length: ${rawText.length} chars`);
      return; // Found working payload — stop trying
    } else {
      console.log("\n⚠️ No text found with this payload shape");
    }
  }

  console.log(
    "\n❌ No payload variant returned extractable text. Check API docs.",
  );
}

const imagePath = process.argv[2];
if (!imagePath) {
  console.error(
    "Usage: GLM_API_KEY=your-key npx tsx scripts/test-glm-ocr.ts <image-path>",
  );
  process.exit(1);
}

testOcr(imagePath).catch(console.error);
