/**
 * GLM-OCR extraction — sends PDF buffer to Zhipu AI's layout parsing API.
 *
 * Self-contained — no imports from src/lib/.
 */
import { GlmOcrResponseSchema, type GlmOcrResponse } from "./schemas";

const GLM_OCR_ENDPOINT = "https://api.z.ai/api/paas/v4/layout_parsing";
const VISION_LLM_ENDPOINT =
  "https://api.z.ai/api/coding/paas/v4/chat/completions";

// ---------------------------------------------------------------------------
// Primary OCR: GLM-OCR layout parsing
// ---------------------------------------------------------------------------

export async function extractFromPdf(
  fileBuffer: Buffer,
  mime: string = "application/pdf",
): Promise<GlmOcrResponse> {
  const apiKey = process.env.GLM_API_KEY;
  if (!apiKey) {
    throw new Error("GLM_API_KEY environment variable is not set");
  }

  const base64 = fileBuffer.toString("base64");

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

  if (!response.ok) {
    const errorBody = await response.text();
    throw new Error(
      `GLM-OCR API failed (${response.status}): ${errorBody.substring(0, 500)}`,
    );
  }

  const data = await response.json();
  return GlmOcrResponseSchema.parse(data);
}

// ---------------------------------------------------------------------------
// Vision NPI fallback: glm-5v-turbo sees text within images that GLM-OCR misses
//
// When GLM-OCR cannot find an NPI (because it's rendered as a styled image
// in the PDF), this function converts the PDF page to a PNG and sends it to
// glm-5v-turbo, which can read text within images. Returns just the NPI string
// or null if not found. This is a last-resort fallback — only called when both
// the LLM extraction and regex fallback fail to find providerId.
// ---------------------------------------------------------------------------

export async function resolveNpiVision(
  fileBuffer: Buffer,
): Promise<string | null> {
  const apiKey = process.env.GLM_API_KEY;
  if (!apiKey) return null;

  try {
    // PDF → PNG (page 1 only — headers/NPIs are always on the first page)
    const { pdf } = await import("pdf-to-img");
    const doc = await pdf(fileBuffer, { scale: 2 });
    let pagePng: Buffer | undefined;
    for await (const page of doc) {
      pagePng = page;
      break; // first page only
    }
    if (!pagePng) return null;

    const base64 = pagePng.toString("base64");

    // Send to vision model with targeted NPI extraction prompt
    const response = await fetch(VISION_LLM_ENDPOINT, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${apiKey}`,
      },
      body: JSON.stringify({
        model: "glm-5v-turbo",
        messages: [
          {
            role: "user",
            content: [
              {
                type: "image_url",
                image_url: {
                  url: `data:image/png;base64,${base64}`,
                },
              },
              {
                type: "text",
                text: "Extract any NPI (National Provider Identifier) number from this invoice image. It is a 10-digit number, usually labeled NPI:, Provider NPI:, or Provider ID. Look in headers, logos, footers, and images. Return ONLY the 10-digit number, or the word null if none found.",
              },
            ],
          },
        ],
      }),
    });

    if (!response.ok) return null;

    const data = await response.json();
    const text: string = data.choices?.[0]?.message?.content ?? "";

    // Extract 10-digit number from response
    const match = text.match(/\b(\d{10})\b/);
    return match?.[1] ?? null;
  } catch {
    // Vision fallback is best-effort — never crash the pipeline
    return null;
  }
}
