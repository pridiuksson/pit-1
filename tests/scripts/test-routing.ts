import { readFileSync } from "fs";
import { join, resolve } from "path";
import { config } from "dotenv";
import { GlmOcrResponseSchema } from "../../src/lib/schemas";
import { routeInvoice } from "../../src/lib/routing";

config({ path: resolve(process.cwd(), ".env.local") });

async function main() {
  const fixtures = [
    "tests/JSONs/easy invoice.json",
    "tests/JSONs/complex invoice.json",
    "tests/JSONs/healthcare_perfect.json",
  ];

  for (const fixturePath of fixtures) {
    const raw = readFileSync(join(process.cwd(), fixturePath), "utf-8");
    const parsed = JSON.parse(raw);
    const ocrJson = GlmOcrResponseSchema.parse(parsed);

    console.log(`\n${"=".repeat(72)}`);
    console.log(`📄 ${fixturePath}`);
    console.log(`${"=".repeat(72)}\n`);

    const decision = await routeInvoice(ocrJson);

    console.log(`Action:   ${decision.action}`);
    console.log(
      `Reasons:  ${decision.reasons.length > 0 ? decision.reasons.join(" | ") : "none"}`,
    );
    console.log(`\nExtracted fields:`);
    console.log(
      `  customerName:    ${JSON.stringify(decision.fields.customerName)}`,
    );
    console.log(
      `  referenceNumber: ${JSON.stringify(decision.fields.referenceNumber)}`,
    );
    console.log(
      `  providerId:      ${JSON.stringify(decision.fields.providerId)}`,
    );
    console.log(
      `  dateOfService:   ${JSON.stringify(decision.fields.dateOfService)}`,
    );
    console.log(
      `  totalAmount:     ${JSON.stringify(decision.fields.totalAmount)}`,
    );
    console.log(`\nPer-field confidence:`);
    for (const [field, confidence] of Object.entries(
      decision.perFieldConfidence,
    )) {
      console.log(`  ${field}: ${confidence}`);
    }
  }
}

main().catch((err) => {
  console.error("Fatal error:", err);
  process.exit(1);
});
