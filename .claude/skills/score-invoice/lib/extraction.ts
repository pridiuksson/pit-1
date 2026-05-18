/**
 * GLM-OCR extraction — sends PDF buffer to Zhipu AI's layout parsing API.
 *
 * Self-contained — no imports from src/lib/.
 */
import { GlmOcrResponseSchema, type GlmOcrResponse } from "./schemas";

const GLM_OCR_ENDPOINT = "https://api.z.ai/api/paas/v4/layout_parsing";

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
