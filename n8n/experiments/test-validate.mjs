// Local runtime test for the live `Validate and build rows` Code node.
// Reads the live workflow detail dump and the DeepSeek extraction results,
// then executes the node's jsCode with mocked `$input` / `$`.
import fs from 'node:fs';

const details = JSON.parse(fs.readFileSync('/tmp/workflow-details.json', 'utf8'));
const workflow = details.structuredContent?.workflow ?? details.workflow;
const node = workflow.nodes.find((n) => n.name === 'Validate and build rows');
if (!node) throw new Error('Validate node not found');
const jsCode = node.parameters.jsCode;

const meta = {
  sourceHash: '0123456789abcdef0123456789abcdef',
  sourceFile: 'Invoice example.png',
  mimeType: 'image/png',
  sourceFileSize: 0,
  documentType: 'transport_invoice',
  batchId: null,
};

for (const index of [1, 2, 3]) {
  const extraction = JSON.parse(
    fs.readFileSync(new URL(`./results/invoice-${index}.academia.json`, import.meta.url), 'utf8'),
  );
  const input = { meta: { ...meta, sourceFile: `Invoice example ${index}.png` }, extraction, parseError: null, rawText: '' };
  const $input = { first: () => ({ json: input }) };
  const $ = () => ({ first: () => ({ json: meta }) });
  const run = new Function('$input', '$', jsCode);
  const out = run($input, $);
  const rows = out[0].json.shipmentRows;
  console.log(`\n=== invoice ${index} (${rows.length} shipments) ===`);
  for (const s of rows) {
    console.log(
      [
        s.shipmentDate,
        s.company,
        `${s.fromCity} -> ${s.toCity}`,
        `pallets=${s.pallets}`,
        `gross=${s.grossWeightKg}`,
        `haul=${s.haulingWeightKg}`,
        `ex=${s.priceExVat}`,
        `status=${s.status}`,
      ].join(' | '),
    );
    for (const f of JSON.parse(s.flags_object)) {
      if (f.code.includes('CITY')) console.log(`   ${f.code}: ${f.message}`);
    }
  }
}
