import { z } from "zod";

export const ExtractedFieldsSchema = z.object({
  customerName: z.string().nullable().describe("Patient/customer name"),
  referenceNumber: z
    .string()
    .nullable()
    .describe("Referral/invoice reference ID"),
  providerId: z.string().nullable().describe("Healthcare provider identifier"),
  dateOfService: z.string().nullable().describe("Service date"),
  totalAmount: z.number().nullable().describe("Total billing amount"),
});

export type ExtractedFields = z.infer<typeof ExtractedFieldsSchema>;

export const ExtractionResultSchema = z.object({
  fields: ExtractedFieldsSchema,
  rawText: z.string().describe("Full OCR text output"),
  scanQuality: z
    .enum(["good", "degraded", "poor"])
    .describe("Image quality assessment"),
  flags: z
    .array(z.string())
    .describe("Issues detected: blurry, missing_page, handwriting, etc."),
});

export type ExtractionResult = z.infer<typeof ExtractionResultSchema>;
