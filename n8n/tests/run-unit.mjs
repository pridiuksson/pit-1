#!/usr/bin/env node
/**
 * Unit test runner for Matmissionen n8n Code nodes (`Validate and build rows`
 * and `Aggregate stats`) plus fixture sanity checks.
 *
 * Usage:
 *   node n8n/tests/run-unit.mjs --local          # Extract jsCode from n8n/workflows/*.ts
 *   node n8n/tests/run-unit.mjs --live           # Fetch jsCode from live n8n via MCP (default)
 *   node n8n/tests/run-unit.mjs --local --strict # Fail if 02-stats-dashboard.ts is missing
 *   node n8n/tests/run-unit.mjs --intake-only    # Only run Validate and build rows tests
 *   node n8n/tests/run-unit.mjs --dashboard-only # Only run Aggregate stats tests
 */

import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '../..');
const FIXTURES_DIR = path.join(__dirname, 'fixtures');
const RESULTS_DIR = path.resolve(__dirname, '../experiments/results');
const INTAKE_TS = path.resolve(__dirname, '../workflows/01-document-intake.ts');
const DASHBOARD_TS = path.resolve(__dirname, '../workflows/02-stats-dashboard.ts');
const INTAKE_WORKFLOW_ID = '3sstoZjxxcwwhTYR';
const PROJECT_ID = 'T620xqWFNre1UVwf';
const MCP_URL = 'https://matmissionen.app.n8n.cloud/mcp-server/http';

const args = new Set(process.argv.slice(2));
const USE_LOCAL = args.has('--local');
const USE_LIVE = args.has('--live') || !USE_LOCAL;
const STRICT = args.has('--strict');
const INTAKE_ONLY = args.has('--intake-only');
const DASHBOARD_ONLY = args.has('--dashboard-only');

// ---------------------------------------------------------------------------
// Helpers: reading files, env, MCP, and extracting jsCode
// ---------------------------------------------------------------------------

function readJson(filePath) {
  return JSON.parse(fs.readFileSync(filePath, 'utf8'));
}

function readEnv() {
  const envPath = path.join(ROOT, '.env.local');
  if (!fs.existsSync(envPath)) return {};
  const env = {};
  for (const line of fs.readFileSync(envPath, 'utf8').split(/\r?\n/)) {
    const m = line.match(/^([A-Z0-9_]+)=(.*)$/);
    if (m) env[m[1]] = m[2];
  }
  return env;
}

function parseSse(text) {
  const events = [];
  let data = [];
  for (const line of text.split(/\r?\n/)) {
    if (line.startsWith('data:')) {
      data.push(line.slice(5).trimStart());
    } else if (line === '' && data.length) {
      events.push(data.join('\n'));
      data = [];
    }
  }
  if (data.length) events.push(data.join('\n'));
  return events;
}

async function mcpCall(name, toolArgs = {}) {
  const token = readEnv().N8N_TOKEN;
  if (!token) throw new Error('N8N_TOKEN missing from .env.local');
  const res = await fetch(MCP_URL, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Accept: 'application/json, text/event-stream',
      Authorization: `Bearer ${token}`,
    },
    body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: toolArgs } }),
  });
  const text = await res.text();
  if (!res.ok) throw new Error(`MCP HTTP ${res.status}: ${text.slice(0, 500)}`);
  const events = parseSse(text);
  const payload = events.length ? events[events.length - 1] : text;
  const msg = JSON.parse(payload);
  if (msg.error) throw new Error(JSON.stringify(msg.error));
  const result = msg.result;
  if (result?.structuredContent) return result.structuredContent;
  if (result?.content?.[0]?.text) return JSON.parse(result.content[0].text);
  return result;
}

/**
 * Extract the jsCode string for a named Code node from a Workflow SDK .ts file.
 */
function extractJsCodeFromTs(tsSource, nodeName) {
  const escaped = nodeName.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const nameRegex = new RegExp(`name\\s*:\\s*(['"])${escaped}\\1`);
  const nameMatch = nameRegex.exec(tsSource);
  if (!nameMatch) return null;

  const afterName = tsSource.slice(nameMatch.index);
  const jsCodeMatch = /jsCode\s*:\s*`/.exec(afterName);
  if (!jsCodeMatch) return null;

  const startQuote = nameMatch.index + jsCodeMatch.index + jsCodeMatch[0].length - 1;
  let i = startQuote + 1;
  while (i < tsSource.length) {
    const ch = tsSource[i];
    if (ch === '\\') {
      i += 2;
      continue;
    }
    if (ch === '`') {
      const literal = tsSource.slice(startQuote, i + 1);
      return new Function(`return ${literal}`)();
    }
    i += 1;
  }
  throw new Error(`Unterminated template literal for jsCode in node "${nodeName}"`);
}

function extractNodeCodeFromWorkflow(workflow, nodeNameOrRegex) {
  const nodes = workflow?.nodes || [];
  const node = nodes.find((n) =>
    typeof nodeNameOrRegex === 'string' ? n.name === nodeNameOrRegex : nodeNameOrRegex.test(n.name),
  );
  return node?.parameters?.jsCode ?? null;
}

async function loadCodeNodes() {
  const out = { validateCode: null, aggregateCode: null, dashboardWorkflow: null, sourceLabel: USE_LOCAL ? 'local .ts' : 'live MCP' };

  if (USE_LOCAL) {
    if (fs.existsSync(INTAKE_TS)) {
      const ts = fs.readFileSync(INTAKE_TS, 'utf8');
      out.validateCode = extractJsCodeFromTs(ts, 'Validate and build rows');
    }
    if (fs.existsSync(DASHBOARD_TS)) {
      const ts = fs.readFileSync(DASHBOARD_TS, 'utf8');
      out.aggregateCode =
        extractJsCodeFromTs(ts, 'Aggregate stats') ||
        extractJsCodeFromTs(ts, 'Aggregate and render') ||
        extractJsCodeFromTs(ts, 'Build stats');
    }
    return out;
  }

  // Live MCP mode
  const intakeDetails = await mcpCall('get_workflow_details', { workflowId: INTAKE_WORKFLOW_ID });
  const intakeWorkflow = intakeDetails.workflow ?? intakeDetails;
  out.validateCode = extractNodeCodeFromWorkflow(intakeWorkflow, 'Validate and build rows');

  const searchRes = await mcpCall('search_workflows', { projectId: PROJECT_ID, query: 'stats' });
  const list = searchRes.data ?? searchRes.workflows ?? [];
  const dashEntry = list.find((w) => /stats|dashboard/i.test(w.name) && w.id !== INTAKE_WORKFLOW_ID);
  if (dashEntry) {
    const dashDetails = await mcpCall('get_workflow_details', { workflowId: dashEntry.id });
    const dashWorkflow = dashDetails.workflow ?? dashDetails;
    out.dashboardWorkflow = dashWorkflow;
    out.aggregateCode = extractNodeCodeFromWorkflow(dashWorkflow, /aggregate/i);
  }
  return out;
}

// ---------------------------------------------------------------------------
// Test harness runner
// ---------------------------------------------------------------------------

let passed = 0;
let failed = 0;
let skipped = 0;

async function runTest(name, fn) {
  try {
    await fn();
    passed += 1;
    console.log(`PASS  ${name}`);
  } catch (err) {
    failed += 1;
    console.error(`FAIL  ${name}`);
    console.error(`      ${err.stack || err.message}`);
  }
}

function skipTest(name, reason) {
  skipped += 1;
  console.log(`SKIP  ${name} (${reason})`);
}

function approxEqual(actual, expected, tol = 0.02, label = 'value') {
  assert.equal(typeof actual, 'number', `${label}: expected number, got ${typeof actual} (${actual})`);
  assert.ok(Number.isFinite(actual), `${label}: expected finite number, got ${actual}`);
  assert.ok(
    Math.abs(actual - expected) <= tol,
    `${label}: expected ${expected} (±${tol}), got ${actual}`,
  );
}

function parseFlags(val) {
  if (Array.isArray(val)) return val;
  if (typeof val === 'string') return JSON.parse(val || '[]');
  return [];
}

function collectFlagCodes(documentRow, shipmentRows) {
  const codes = new Set();
  for (const f of parseFlags(documentRow.flags_object)) codes.add(f.code);
  for (const s of shipmentRows || []) {
    for (const f of parseFlags(s.flags_object)) codes.add(f.code);
  }
  return codes;
}

function runValidateNode(jsCode, input, metaOverride = {}) {
  const meta = {
    sourceHash: '0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef',
    sourceFile: 'Invoice example.png',
    mimeType: 'image/png',
    fileSize: 12345,
    documentType: 'transport_invoice',
    batchId: null,
    validationRules: JSON.stringify({
      defaultVatRate: 0.25,
      maxPricePerKg: 10,
      minPricePerKg: 0.1,
      maxPricePerPallet: 5000,
      minPricePerPallet: 50,
      dateOutlierDays: 90,
      confidenceThreshold: 0.7,
    }),
    ...metaOverride,
  };
  const payload = { meta, ...input, meta: { ...meta, ...(input.meta || {}) } };
  const $input = {
    first: () => ({ json: payload }),
    all: () => [{ json: payload }],
  };
  const $ = () => ({
    first: () => ({ json: payload.meta }),
    all: () => [{ json: payload.meta }],
  });
  const fn = new Function('$input', '$', jsCode);
  const out = fn($input, $);
  assert.ok(Array.isArray(out) && out.length > 0, 'Validate node must return non-empty array');
  return out[0].json;
}

function assertMatchesExpectedInvoice(actual, expected, label) {
  const { documentRow, shipmentRows } = actual;
  const expDoc = expected.document;
  assert.equal(documentRow.invoiceNumber, expDoc.invoiceNumber, `${label} invoiceNumber`);
  assert.equal(documentRow.invoiceDate, expDoc.invoiceDate, `${label} invoiceDate`);
  assert.equal(documentRow.shipmentCount, expDoc.shipmentCount, `${label} shipmentCount`);
  assert.equal(documentRow.totalPallets, expDoc.totalPallets, `${label} totalPallets`);
  assert.equal(documentRow.totalHaulingWeightKg, expDoc.totalHaulingWeightKg, `${label} totalHaulingWeightKg`);
  assert.equal(documentRow.status, expDoc.status, `${label} status`);
  assert.equal(shipmentRows.length, expected.shipments.length, `${label} shipmentRows length`);

  for (let i = 0; i < expected.shipments.length; i++) {
    const act = shipmentRows[i];
    const exp = expected.shipments[i];
    const rowTag = `${label} row ${i + 1}`;
    if (exp.shipmentId !== undefined) assert.equal(act.shipmentId, exp.shipmentId, `${rowTag} shipmentId`);
    assert.equal(act.shipmentDate, exp.shipmentDate, `${rowTag} shipmentDate`);
    assert.equal(act.company, exp.company, `${rowTag} company`);
    if (exp.fromCityOptional) {
      assert.ok(act.fromCity === exp.fromCity || act.fromCity === null, `${rowTag} fromCity (${act.fromCity})`);
    } else {
      assert.equal(act.fromCity, exp.fromCity, `${rowTag} fromCity`);
    }
    assert.equal(act.toCity, exp.toCity, `${rowTag} toCity`);
    assert.equal(act.bookedAt, exp.bookedAt, `${rowTag} bookedAt`);
    assert.equal(act.haulageContractor, exp.haulageContractor, `${rowTag} haulageContractor`);
    assert.equal(act.pallets, exp.pallets, `${rowTag} pallets`);
    assert.equal(act.grossWeightKg, exp.grossWeightKg, `${rowTag} grossWeightKg`);
    assert.equal(act.haulingWeightKg, exp.haulingWeightKg, `${rowTag} haulingWeightKg`);
    if (exp.priceExVat === null) {
      assert.equal(act.priceExVat, null, `${rowTag} priceExVat`);
      assert.equal(act.priceIncVat, null, `${rowTag} priceIncVat`);
    } else {
      approxEqual(act.priceExVat, exp.priceExVat, 0.01, `${rowTag} priceExVat`);
      approxEqual(act.priceIncVat, exp.priceIncVat, 0.02, `${rowTag} priceIncVat`);
    }
  }

  const codes = collectFlagCodes(documentRow, shipmentRows);
  for (const reqCode of expected.requiredFlagCodes || []) {
    assert.ok(codes.has(reqCode), `${label}: missing required flag ${reqCode}; got [${[...codes].join(', ')}]`);
  }
  for (const forbCode of expected.forbiddenFlagCodes || []) {
    assert.ok(!codes.has(forbCode), `${label}: forbidden flag ${forbCode} present`);
  }
}

// ---------------------------------------------------------------------------
// Patched clean extractions for H1, H2, H3
// ---------------------------------------------------------------------------

function buildCleanExtraction1() {
  const raw = readJson(path.join(RESULTS_DIR, 'invoice-1.academia.json'));
  const cloned = structuredClone(raw);
  cloned.shipments[0].company = 'Supplier A';
  cloned.shipments[0].fromCity = null;
  cloned.shipments[0].fromCitySource = 'missing';
  cloned.shipments[0].unit = 'St';
  cloned.shipments[1].company = 'Supplier A';
  cloned.shipments[1].fromCity = null;
  cloned.shipments[1].fromCitySource = 'missing';
  cloned.shipments[1].unit = 'Kg';
  cloned.shipments[1].evidence.pallets = 'Frakt 1 Pall Västerås/Eskilstuna 1 Kg';
  return cloned;
}

function buildCleanExtraction2() {
  const raw = readJson(path.join(RESULTS_DIR, 'invoice-2.academia.json'));
  const cloned = structuredClone(raw);
  cloned.shipments[2].company = 'Supplier C';
  cloned.shipments[2].fromCity = 'Västervik';
  cloned.shipments[3].company = 'Supplier C';
  cloned.shipments[3].fromCity = 'Västervik';
  return cloned;
}

function buildCleanExtraction3() {
  const raw = readJson(path.join(RESULTS_DIR, 'invoice-3.academia.json'));
  const cloned = structuredClone(raw);
  cloned.shipments[0].fromCity = 'Västerås';
  cloned.shipments[0].fromCitySource = 'reference';
  cloned.shipments[0].reference = 'Mm Västerås 261021 Trollhättan';
  return cloned;
}

// ---------------------------------------------------------------------------
// Dashboard aggregator helper
// ---------------------------------------------------------------------------

function runAggregateNode(jsCode, documents, shipments, format = 'json') {
  const docItems = documents.map((d) => ({ json: d }));
  const shipItems = shipments.map((s) => ({ json: s }));
  const $input = {
    all: () => shipItems,
    first: () => shipItems[0] ?? { json: {} },
  };
  const $ = (nodeName) => {
    const name = String(nodeName || '').toLowerCase();
    if (name.includes('doc')) {
      return { all: () => docItems, first: () => docItems[0] ?? { json: {} } };
    }
    if (name.includes('ship')) {
      return { all: () => shipItems, first: () => shipItems[0] ?? { json: {} } };
    }
    if (name.includes('webhook')) {
      return {
        first: () => ({ json: { query: { format }, headers: {}, params: {} } }),
        all: () => [{ json: { query: { format }, headers: {}, params: {} } }],
      };
    }
    return { all: () => [], first: () => ({ json: {} }) };
  };
  const fn = new Function('$input', '$', jsCode);
  const out = fn($input, $);
  assert.ok(Array.isArray(out) && out.length > 0, 'Aggregate node must return non-empty array');
  return out[0].json;
}

function pick(obj, keys) {
  for (const k of keys) {
    if (obj && obj[k] !== undefined) return obj[k];
  }
  return undefined;
}

function buildThreeInvoiceDataset() {
  const e1 = readJson(path.join(FIXTURES_DIR, 'invoice-1.expected.json'));
  const e2 = readJson(path.join(FIXTURES_DIR, 'invoice-2.expected.json'));
  const e3 = readJson(path.join(FIXTURES_DIR, 'invoice-3.expected.json'));

  const docs = [
    {
      ...e1.document,
      documentId: 'doc-inv-1',
      sourceHash: 'hash-1',
      invoiceKey: 'unknown|F301591119',
      flags_object: JSON.stringify(e1.requiredFlagCodes.map((code) => ({ code, severity: 'warning', message: code }))),
    },
    {
      ...e2.document,
      documentId: 'doc-inv-2',
      sourceHash: 'hash-2',
      invoiceKey: 'unknown|100248696',
      flags_object: JSON.stringify(e2.requiredFlagCodes.map((code) => ({ code, severity: 'warning', message: code }))),
    },
    {
      ...e3.document,
      documentId: 'doc-inv-3',
      sourceHash: 'hash-3',
      invoiceKey: 'unknown|230406',
      flags_object: JSON.stringify(e3.requiredFlagCodes.map((code) => ({ code, severity: 'warning', message: code }))),
    },
    {
      ...e3.document,
      documentId: 'doc-inv-3-dup',
      sourceHash: 'hash-3',
      invoiceKey: 'unknown|230406',
      status: 'duplicate',
      flags_object: JSON.stringify([{ code: 'DUPLICATE_DOCUMENT', severity: 'error', message: 'Duplicate' }]),
    },
  ];

  const makeShip = (s, docId, idx, flagCodes) => ({
    ...s,
    documentId: docId,
    shipmentKey: `${docId}|${s.shipmentId || idx}`,
    status: flagCodes.length ? 'needs_review' : 'accepted',
    flags_object: JSON.stringify(flagCodes.map((code) => ({ code, severity: 'warning', message: code }))),
  });

  const shipments = [
    ...e1.shipments.map((s, i) => makeShip(s, 'doc-inv-1', i, ['WEIGHT_MISSING', 'BOOKED_AT_MISSING', 'HAULIER_MISSING', 'VAT_RATE_ASSUMED'])),
    ...e2.shipments.map((s, i) => {
      const f = ['BOOKED_AT_MISSING', 'HAULIER_MISSING', 'VAT_RATE_ASSUMED'];
      if (i === 0) f.push('DATE_CLUSTER_OUTLIER');
      if (i === 3) f.push('SHIPMENT_TOTAL_MISSING');
      return makeShip(s, 'doc-inv-2', i, f);
    }),
    ...e3.shipments.map((s, i) => makeShip(s, 'doc-inv-3', i, ['VAT_MISMATCH', 'BOOKED_AT_MISSING'])),
  ];

  return { docs, shipments };
}

// ---------------------------------------------------------------------------
// Main
// ---------------------------------------------------------------------------

async function main() {
  console.log(`Running Matmissionen unit tests (${USE_LOCAL ? 'local .ts' : 'live MCP'})...`);

  // Always run fixture sanity checks
  await runTest('Fixtures: excel-rows.json matches §9.1 ground truth (36 rows, 147 pallets, 92,090 kg, 90,994.46 / 113,743.075)', () => {
    const excel = readJson(path.join(FIXTURES_DIR, 'excel-rows.json'));
    assert.equal(excel.length, 36);
    const pallets = excel.reduce((s, r) => s + r.pallets, 0);
    const kg = excel.reduce((s, r) => s + r.haulingWeightKg, 0);
    const exVat = excel.reduce((s, r) => s + r.priceExVat, 0);
    const incVat = excel.reduce((s, r) => s + r.priceIncVat, 0);
    assert.equal(pallets, 147);
    assert.equal(kg, 92090);
    approxEqual(exVat, 90994.46, 0.001, 'excel exVat');
    approxEqual(incVat, 113743.075, 0.02, 'excel incVat');
    approxEqual(exVat / pallets, 619.01, 0.005, 'excel perPallet');
    approxEqual(exVat / kg, 0.9881, 0.0001, 'excel perKg');
  });

  await runTest('Fixtures: invoice-{1,2,3}.expected.json match §0 acceptance headline (10 shipments, 25 pallets, 14,660 kg)', () => {
    const inv1 = readJson(path.join(FIXTURES_DIR, 'invoice-1.expected.json'));
    const inv2 = readJson(path.join(FIXTURES_DIR, 'invoice-2.expected.json'));
    const inv3 = readJson(path.join(FIXTURES_DIR, 'invoice-3.expected.json'));
    const allShipments = [...inv1.shipments, ...inv2.shipments, ...inv3.shipments];
    assert.equal(allShipments.length, 10);
    const pallets = allShipments.reduce((s, r) => s + (r.pallets || 0), 0);
    const kg = allShipments.reduce((s, r) => s + (r.haulingWeightKg || 0), 0);
    const exVat = allShipments.reduce((s, r) => s + (r.priceExVat || 0), 0);
    const incVat = allShipments.reduce((s, r) => s + (r.priceIncVat || 0), 0);
    const costedPallets = allShipments.filter((r) => r.priceExVat != null && r.pallets > 0).reduce((s, r) => s + r.pallets, 0);
    const costedKgRows = allShipments.filter((r) => r.priceExVat != null && r.haulingWeightKg > 0);
    const costedKg = costedKgRows.reduce((s, r) => s + r.haulingWeightKg, 0);
    const costedKgExVat = costedKgRows.reduce((s, r) => s + r.priceExVat, 0);

    assert.equal(pallets, 25);
    assert.equal(kg, 14660);
    approxEqual(exVat, 25493.6, 0.01, 'combined exVat');
    approxEqual(incVat, 31867.0, 0.02, 'combined incVat');
    assert.equal(costedPallets, 23);
    approxEqual(exVat / costedPallets, 1108.42, 0.01, 'combined perPallet');
    assert.equal(costedKg, 13920);
    approxEqual(costedKgExVat / costedKg, 1.6878, 0.0001, 'combined perKg');
  });

  const nodes = await loadCodeNodes();

  if (!DASHBOARD_ONLY) {
    if (!nodes.validateCode) {
      throw new Error('Could not load jsCode for `Validate and build rows`');
    }

    await runTest('H1: Validate and build rows — Invoice 1 (F301591119) matches fixture & flags', () => {
      const expected = readJson(path.join(FIXTURES_DIR, 'invoice-1.expected.json'));
      const actual = runValidateNode(nodes.validateCode, {
        extraction: buildCleanExtraction1(),
        parseError: null,
        rawText: '',
      }, { sourceFile: 'Invoice example 1.png' });
      assertMatchesExpectedInvoice(actual, expected, 'H1');
    });

    await runTest('H1b: Raw invoice-1.academia.json normalizes Stockholms Stadsmission -> company=null without COMPANY_MISSING', () => {
      const raw1 = readJson(path.join(RESULTS_DIR, 'invoice-1.academia.json'));
      const actual = runValidateNode(nodes.validateCode, {
        extraction: raw1,
        parseError: null,
        rawText: '',
      }, { sourceFile: 'Invoice example 1.png' });
      for (const s of actual.shipmentRows) {
        assert.equal(s.company, null, 'Internal customer Stockholms Stadsmission must become null');
      }
      const codes = collectFlagCodes(actual.documentRow, actual.shipmentRows);
      assert.ok(!codes.has('COMPANY_MISSING'), 'COMPANY_MISSING must be removed');
    });

    await runTest('H2: Validate and build rows — Invoice 2 (100248696) matches fixture, null row 4, outlier', () => {
      const expected = readJson(path.join(FIXTURES_DIR, 'invoice-2.expected.json'));
      const actual = runValidateNode(nodes.validateCode, {
        extraction: buildCleanExtraction2(),
        parseError: null,
        rawText: '',
      }, { sourceFile: 'Invoice example 2.png' });
      assertMatchesExpectedInvoice(actual, expected, 'H2');
    });

    await runTest('H2b: Raw invoice-2.academia.json triggers FROM_CITY_CORRECTED_FROM_EVIDENCE (Västerås -> Västervik)', () => {
      const raw2 = readJson(path.join(RESULTS_DIR, 'invoice-2.academia.json'));
      const actual = runValidateNode(nodes.validateCode, {
        extraction: raw2,
        parseError: null,
        rawText: '',
      }, { sourceFile: 'Invoice example 2.png' });
      assert.equal(actual.shipmentRows[2].fromCity, 'Västervik');
      assert.equal(actual.shipmentRows[3].fromCity, 'Västervik');
      const codes = collectFlagCodes(actual.documentRow, actual.shipmentRows);
      assert.ok(codes.has('FROM_CITY_CORRECTED_FROM_EVIDENCE'), 'Expected FROM_CITY_CORRECTED_FROM_EVIDENCE');
    });

    await runTest('H3: Validate and build rows — Invoice 3 (230406) matches fixture, VAT_MISMATCH, chargeable weights', () => {
      const expected = readJson(path.join(FIXTURES_DIR, 'invoice-3.expected.json'));
      const actual = runValidateNode(nodes.validateCode, {
        extraction: buildCleanExtraction3(),
        parseError: null,
        rawText: '',
      }, { sourceFile: 'Invoice example 3.png' });
      assertMatchesExpectedInvoice(actual, expected, 'H3');
    });

    await runTest('C2: Parse failure -> 1 failed document row, 0 shipments, EXTRACTION_PARSE_FAILED', () => {
      const actual = runValidateNode(nodes.validateCode, {
        extraction: null,
        parseError: 'Unexpected token in JSON',
        rawText: 'not valid json',
      });
      assert.equal(actual.documentRow.status, 'failed');
      assert.equal(actual.shipmentRows.length, 0);
      const codes = collectFlagCodes(actual.documentRow, actual.shipmentRows);
      assert.ok(codes.has('EXTRACTION_PARSE_FAILED'));
    });

    await runTest('C3: Missing weight stays null (never 0 or inferred)', () => {
      const actual = runValidateNode(nodes.validateCode, {
        extraction: buildCleanExtraction1(),
        parseError: null,
        rawText: '',
      });
      for (const s of actual.shipmentRows) {
        assert.equal(s.haulingWeightKg, null);
        assert.equal(s.grossWeightKg, null);
      }
    });

    await runTest('C7: UNKNOWN_DOCUMENT_TYPE -> clean flag, 0 shipments, no crash', () => {
      const actual = runValidateNode(
        nodes.validateCode,
        { extraction: null, parseError: null, rawText: '' },
        { documentType: 'energy_bill', configError: 'UNKNOWN_DOCUMENT_TYPE' },
      );
      assert.equal(actual.shipmentRows.length, 0);
      const codes = collectFlagCodes(actual.documentRow, actual.shipmentRows);
      assert.ok(codes.has('UNKNOWN_DOCUMENT_TYPE'), `Expected UNKNOWN_DOCUMENT_TYPE; got [${[...codes].join(', ')}]`);
    });

    await runTest('Slice 5 (intake): energy_bill extraction matches energy-bill.expected.json', () => {
      const exp = readJson(path.join(FIXTURES_DIR, 'energy-bill.expected.json'));
      const actual = runValidateNode(nodes.validateCode, {
        extraction: { ...exp.document, ...exp.energyDetails },
        parseError: null,
        rawText: '',
      }, { documentType: 'energy_bill', sourceFile: 'sample-energy-bill.pdf' });
      assert.equal(actual.documentRow.documentType, 'energy_bill');
      assert.equal(actual.documentRow.invoiceNumber, exp.document.invoiceNumber);
      assert.equal(actual.documentRow.status, exp.document.status);
      assert.equal(actual.shipmentRows.length, 0);
      approxEqual(actual.documentRow.printedTotalExVat, exp.document.printedTotalExVat, 0.01, 'energy exVat');
      approxEqual(actual.documentRow.printedTotalIncVat, exp.document.printedTotalIncVat, 0.01, 'energy incVat');
    });
  }

  if (!INTAKE_ONLY) {
    if (!nodes.aggregateCode) {
      if (STRICT) {
        throw new Error('Aggregate stats Code node not found (02-stats-dashboard.ts or live workflow missing)');
      }
      skipTest('Dashboard aggregator suite (H6, acceptance, C5, C6, Slice 4)', '02-stats-dashboard not created/deployed yet');
    } else {
      await runTest('H6: Aggregate stats — Excel 36-row parity', () => {
        const excelRows = readJson(path.join(FIXTURES_DIR, 'excel-rows.json'));
        const excelDoc = [
          { documentId: 'excel-sep-2026', documentType: 'transport_invoice', status: 'accepted', flags_object: '[]' },
        ];
        const out = runAggregateNode(nodes.aggregateCode, excelDoc, excelRows, 'json');
        const stats = out.aggregate ?? out.stats ?? out;
        const totals = stats.totals ?? stats.summary ?? stats;
        assert.equal(pick(totals, ['pallets', 'totalPallets']), 147);
        assert.equal(pick(totals, ['haulingWeightKg', 'haulingKg', 'totalHaulingWeightKg']), 92090);
        approxEqual(pick(totals, ['priceExVat', 'exVat', 'totalExVat']), 90994.46, 0.02, 'H6 exVat');
        approxEqual(pick(totals, ['priceIncVat', 'incVat', 'totalIncVat']), 113743.075, 0.02, 'H6 incVat');
        approxEqual(pick(totals, ['costPerPalletExVat', 'costPerPallet', 'pricePerPalletExVat']), 619.01, 0.01, 'H6 costPerPallet');
        approxEqual(pick(totals, ['costPerKgExVat', 'costPerKg', 'pricePerKgExVat']), 0.9881, 0.0005, 'H6 costPerKg');
      });

      await runTest('Acceptance + H4 exclusion: 3 invoices + 1 duplicate -> 3 docs, 10 shipments, 25 pallets, 14,660 kg', () => {
        const { docs, shipments } = buildThreeInvoiceDataset();
        const out = runAggregateNode(nodes.aggregateCode, docs, shipments, 'json');
        const stats = out.aggregate ?? out.stats ?? out;
        const totals = stats.totals ?? stats.summary ?? stats;
        assert.equal(pick(totals, ['documents', 'documentCount']), 3);
        assert.equal(pick(totals, ['duplicateDocuments']), 1);
        assert.equal(pick(totals, ['shipments', 'shipmentCount']), 10);
        assert.equal(pick(totals, ['pallets', 'totalPallets']), 25);
        assert.equal(pick(totals, ['haulingWeightKg', 'haulingKg', 'totalHaulingWeightKg']), 14660);
        approxEqual(pick(totals, ['priceExVat', 'exVat', 'totalExVat']), 25493.6, 0.02, '3-inv exVat');
        approxEqual(pick(totals, ['priceIncVat', 'incVat', 'totalIncVat']), 31867.0, 0.02, '3-inv incVat');
        approxEqual(pick(totals, ['costPerPalletExVat', 'costPerPallet', 'pricePerPalletExVat']), 1108.42, 0.02, '3-inv costPerPallet');
        approxEqual(pick(totals, ['costPerKgExVat', 'costPerKg', 'pricePerKgExVat']), 1.6878, 0.0005, '3-inv costPerKg');
        if (stats.coverage) {
          assert.equal(stats.coverage.palletCostedRows, 9);
          assert.equal(stats.coverage.kgCostedRows, 7);
          assert.equal(stats.coverage.totalRows, 10);
        }
      });

      await runTest('C5: Empty documents & shipments -> empty HTML state & zero totals without crash', () => {
        const out = runAggregateNode(nodes.aggregateCode, [], [], 'html');
        const stats = out.aggregate ?? out.stats ?? out;
        const totals = stats.totals ?? stats.summary ?? stats;
        assert.equal(pick(totals, ['documents', 'documentCount']) ?? 0, 0);
        assert.equal(pick(totals, ['shipments', 'shipmentCount']) ?? 0, 0);
        const serialized = JSON.stringify(stats);
        assert.ok(!serialized.includes('NaN'), 'Output must not contain NaN');
        if (typeof out.html === 'string') {
          assert.ok(out.html.length > 50, 'HTML empty state should be non-empty');
        }
      });

      await runTest('C6: Shipments with null price/weight do not produce NaN', () => {
        const docs = [{ documentId: 'd-null', documentType: 'transport_invoice', status: 'needs_review', flags_object: '[]' }];
        const ships = [{ documentId: 'd-null', pallets: null, haulingWeightKg: null, priceExVat: null, priceIncVat: null, status: 'needs_review', flags_object: '[]' }];
        const out = runAggregateNode(nodes.aggregateCode, docs, ships, 'json');
        assert.ok(!JSON.stringify(out).includes('NaN'), 'Null fields must never yield NaN');
      });

      await runTest('Slice 4: Supplier quality (byCompany, byBookedAt), insights, and CSV formula guard', () => {
        const { docs, shipments } = buildThreeInvoiceDataset();
        const out = runAggregateNode(nodes.aggregateCode, docs, shipments, 'json');
        const stats = out.aggregate ?? out.stats ?? out;
        const byCompany = stats.byCompany ?? stats.quality?.byCompany;
        const byBookedAt = stats.byBookedAt ?? stats.quality?.byBookedAt;
        assert.ok(byCompany && (Array.isArray(byCompany) ? byCompany.length > 0 : Object.keys(byCompany).length > 0), 'byCompany present');
        assert.ok(byBookedAt !== undefined, 'byBookedAt present');
        const insightsText = JSON.stringify(stats.insights ?? []).toLowerCase();
        assert.ok(insightsText.includes('supplier a'), 'Insights mention Supplier A');
        assert.ok(insightsText.includes('100248696'), 'Insights mention invoice 100248696');
        assert.ok(insightsText.includes('vat'), 'Insights mention ambiguous VAT');
        assert.ok(insightsText.includes('2026-03-06'), 'Insights mention 2026-03-06 outlier');
        assert.ok(insightsText.includes('cost over time:'), 'Insights include cost over time trend');

        // CSV formula injection test
        const csvOut = runAggregateNode(
          nodes.aggregateCode,
          docs.slice(0, 1),
          [{ ...shipments[0], company: '=CMD()' }],
          'csv',
        );
        const csvStr = typeof csvOut.csv === 'string' ? csvOut.csv : typeof csvOut.body === 'string' ? csvOut.body : '';
        assert.ok(csvStr.includes("'=CMD()"), `CSV must neutralize formula injection (=CMD() -> '=CMD()); got:\n${csvStr.slice(0, 400)}`);
      });

      await runTest('Slice 5: energy_bill separated from transport cost/pallet and cost/kg', () => {
        const { docs, shipments } = buildThreeInvoiceDataset();
        const energyExp = readJson(path.join(FIXTURES_DIR, 'energy-bill.expected.json'));
        const docsWithEnergy = [
          ...docs,
          {
            ...energyExp.document,
            documentId: 'doc-energy-1',
            flags_object: '[]',
            rawExtraction_object: JSON.stringify({ ...energyExp.document, ...energyExp.energyDetails }),
          },
        ];
        const out = runAggregateNode(nodes.aggregateCode, docsWithEnergy, shipments, 'json');
        const stats = out.aggregate ?? out.stats ?? out;
        assert.equal(stats.documents, 3, 'Transport document count stays 3');
        assert.equal(stats.shipments, 10, 'Transport shipment count stays 10');
        assert.equal(stats.pallets, 25, 'Transport pallets stay 25');
        assert.equal(stats.haulingWeightKg, 14660, 'Transport hauling kg stay 14,660');
        approxEqual(stats.priceExVat, 25493.6, 0.02, 'Transport exVat unaffected by energy bill');
        approxEqual(stats.costPerPalletExVat, 1108.42, 0.02, 'Transport costPerPallet unaffected by energy bill');
        approxEqual(stats.costPerKgExVat, 1.6878, 0.0005, 'Transport costPerKg unaffected by energy bill');
        assert.ok(stats.energy, 'energy breakdown present');
        assert.equal(stats.energy.documents, 1);
        assert.equal(stats.energy.totalKwh, 3500);
        approxEqual(stats.energy.totalExVat, 4200.0, 0.01, 'energy exVat');
        approxEqual(stats.energy.totalIncVat, 5250.0, 0.01, 'energy incVat');
      });
    }
  }

  console.log(`\nSummary: ${passed} passed, ${failed} failed, ${skipped} skipped.`);
  if (failed > 0) process.exit(1);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
