/**
 * Zod schemas for GLM-OCR API response validation.
 *
 * Self-contained — no imports from src/lib/.
 * Source of truth for the score-invoice skill.
 */
import { z } from "zod";

const LayoutBlockSchema = z.object({
  bbox_2d: z.tuple([z.number(), z.number(), z.number(), z.number()]),
  content: z.string().optional(),
  index: z.number(),
  label: z.enum(["text", "table", "image"]),
  native_label: z.string(),
  height: z.number().optional(),
  width: z.number().optional(),
});

export const GlmOcrResponseSchema = z.object({
  md_results: z.string(),
  layout_details: z.array(z.array(LayoutBlockSchema)),
  data_info: z.object({
    num_pages: z.number(),
    pages: z.array(z.object({ height: z.number(), width: z.number() })),
  }),
  usage: z.object({
    completion_tokens: z.number(),
    prompt_tokens: z.number(),
    total_tokens: z.number(),
  }),
});

export type GlmOcrResponse = z.infer<typeof GlmOcrResponseSchema>;
