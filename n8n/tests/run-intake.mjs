#!/usr/bin/env node
/**
 * E2E intake test runner for Matmissionen n8n workflow (`01-document-intake`).
 *
 * Usage:
 *   node n8n/tests/run-intake.mjs <invoice-1|invoice-2|invoice-3|invoice-1-pdf|duplicate|unknown-type|energy-bill|all>
 *
 * Options:
 *   --form-url <url>       Override form URL (default: https://matmissionen.app.n8n.cloud/form/matmissionen-intake)
 *   --workflow-id <id>     Override workflow ID (default: 3sstoZjxxcwwhTYR)
 *   --timeout <seconds>    Execution wait timeout (default: 120)
 *   --file <path>          Custom sample file (e.g. for energy-bill)
 */

import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '../..');
const FIXTURES_DIR = path.join(__dirname, 'fixtures');
const SAMPLES_DIR = path.join(ROOT, 'Matmissionen Sample Documents');

const PROJECT_ID = 'T620xqWFNre1UVwf';
const DOCUMENTS_TABLE_ID = 'HJDH1Frpj235Z3IH';
const SHIPMENTS_TABLE_ID = 'RCNYmk0aPPU0gNJj';
const DOC_TYPES_TABLE_ID = '2RYCzXgNBlaSoNC8';
const MCP_URL = 'https://matmissionen.app.n8n.cloud/mcp-server/http';

function parseCli(argv) {
  const opts = {
    target: null,
    formUrl: 'https://matmissionen.app.n8n.cloud/form/matmissionen-intake',
    workflowId: '3sstoZjxxcwwhTYR',
    timeoutSec: 120,
    file: null,
  };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--form-url') opts.formUrl = argv[++i];
    else if (a === '--workflow-id') opts.workflowId = argv[++i];
    else if (a === '--timeout') opts.timeoutSec = Number(argv[++i]);
    else if (a === '--file') opts.file = argv[++i];
    else if (!a.startsWith('--') && !opts.target) opts.target = a;
  }
  return opts;
}

const VALID_TARGETS = ['invoice-1', 'invoice-2', 'invoice-3', 'invoice-1-pdf', 'duplicate', 'unknown-type', 'energy-bill', 'all'];
const opts = parseCli(process.argv.slice(2));
if (!opts.target || !VALID_TARGETS.includes(opts.target)) {
  console.error(`Usage: node n8n/tests/run-intake.mjs <${VALID_TARGETS.join('|')}> [--form-url URL] [--timeout SEC]`);
  process.exit(1);
}

// ---------------------------------------------------------------------------
// Helpers: env, MCP, form submission, polling
// ---------------------------------------------------------------------------

function readEnv() {
  const envPath = path.join(ROOT, '.env.local');
  if (!fs.existsSync(envPath)) throw new Error('.env.local not found (required for N8N_TOKEN)');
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
    if (line.startsWith('data:')) data.push(line.slice(5).trimStart());
    else if (line === '' && data.length) {
      events.push(data.join('\n'));
      data = [];
    }
  }
  if (data.length) events.push(data.join('\n'));
  return events;
}

async function mcpCall(name, toolArgs = {}, attempt = 0) {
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
  if (res.status === 429 && attempt < 4) {
    await new Promise((r) => setTimeout(r, 3000 * (attempt + 1)));
    return mcpCall(name, toolArgs, attempt + 1);
  }
  if (!res.ok) throw new Error(`MCP HTTP ${res.status}: ${text.slice(0, 500)}`);
  const events = parseSse(text);
  const payload = events.length ? events[events.length - 1] : text;
  const msg = JSON.parse(payload);
  if (msg.error) throw new Error(JSON.stringify(msg.error));
  const result = msg.result;
  if (result?.isError) throw new Error(result?.content?.[0]?.text || JSON.stringify(result));
  if (result?.structuredContent) return result.structuredContent;
  if (result?.content?.[0]?.text) return JSON.parse(result.content[0].text);
  return result;
}

function readJson(p) {
  return JSON.parse(fs.readFileSync(p, 'utf8'));
}

function approxEqual(actual, expected, tol = 0.02, label = 'value') {
  assert.equal(typeof actual, 'number', `${label}: expected number, got ${typeof actual} (${actual})`);
  assert.ok(Number.isFinite(actual), `${label}: expected finite number, got ${actual}`);
  assert.ok(Math.abs(actual - expected) <= tol, `${label}: expected ${expected} (±${tol}), got ${actual}`);
}

function parseFlags(val) {
  if (Array.isArray(val)) return val;
  if (typeof val === 'string') return JSON.parse(val || '[]');
  return [];
}

function collectFlagCodes(documentRow, shipmentRows) {
  const codes = new Set();
  for (const f of parseFlags(documentRow?.flags_object)) codes.add(f.code);
  for (const s of shipmentRows || []) {
    for (const f of parseFlags(s.flags_object)) codes.add(f.code);
  }
  return codes;
}

async function getAllRows(dataTableId, limit = 100) {
  const res = await mcpCall('get_data_table_rows', {
    projectId: PROJECT_ID,
    dataTableId,
    limit,
  });
  return res.rows ?? res.data ?? [];
}

async function detectFormFieldNames(formUrl) {
  try {
    const res = await fetch(formUrl);
    if (!res.ok) return { fileField: 'data', typeField: 'documentType' };
    const html = await res.text();
    const usesPositional = /name=["']field-0["']/.test(html);
    if (usesPositional) {
      return { fileField: 'field-0', typeField: 'field-1' };
    }
  } catch {
    // ignore and use explicit fieldName
  }
  return { fileField: 'data', typeField: 'documentType' };
}

async function submitAndWait({ filePath, fileName, mimeType, documentType }) {
  const buf = fs.readFileSync(filePath);
  const sourceHash = crypto.createHash('sha256').update(buf).digest('hex');

  const before = await mcpCall('search_workflow_executions', {
    workflowId: opts.workflowId,
    limit: 10,
  });
  const beforeIds = new Set((before.data ?? []).map((e) => String(e.id)));
  const submitStartedAt = Date.now();

  const { fileField, typeField } = await detectFormFieldNames(opts.formUrl);
  const form = new FormData();
  form.append(fileField, new Blob([buf], { type: mimeType }), fileName);
  form.append(typeField, documentType);

  console.log(`POST ${opts.formUrl} (${fileName}, ${documentType}, sha256=${sourceHash.slice(0, 12)}...)`);
  const postRes = await fetch(opts.formUrl, { method: 'POST', body: form });
  const postBody = await postRes.text();
  if (!postRes.ok) {
    throw new Error(`Form POST failed: HTTP ${postRes.status}: ${postBody.slice(0, 500)}`);
  }

  const deadline = Date.now() + opts.timeoutSec * 1000;
  let targetExec = null;
  while (Date.now() < deadline) {
    await new Promise((r) => setTimeout(r, 4000));
    const execs = await mcpCall('search_workflow_executions', {
      workflowId: opts.workflowId,
      limit: 10,
    });
    const candidates = (execs.data ?? []).filter(
      (e) => !beforeIds.has(String(e.id)) || new Date(e.startedAt).getTime() >= submitStartedAt - 5000,
    );
    if (candidates.length > 0) {
      const newest = candidates.sort((a, b) => Number(b.id) - Number(a.id))[0];
      if (newest.status === 'success' || newest.status === 'error' || newest.status === 'crashed') {
        targetExec = newest;
        break;
      }
    }
  }

  if (!targetExec) {
    throw new Error(`Timed out after ${opts.timeoutSec}s waiting for workflow execution`);
  }

  const detail = await mcpCall('get_workflow_execution', {
    workflowId: opts.workflowId,
    executionId: String(targetExec.id),
    nodeNames: ['Validate and build rows'],
    includeData: true,
  });

  const status = detail.execution?.status ?? targetExec.status;
  if (status !== 'success') {
    const errMsg = detail.data?.resultData?.error?.message || JSON.stringify(detail.data?.resultData?.error || status);
    throw new Error(`Execution ${targetExec.id} ended with status=${status}: ${errMsg}`);
  }

  const validateRun = detail.data?.resultData?.runData?.['Validate and build rows']?.[0];
  const validateOut = validateRun?.data?.main?.[0]?.[0]?.json ?? null;

  return { executionId: String(targetExec.id), sourceHash, validateOut };
}

function assertDataTableColumnsPopulated(docRow, shipRows, expected, label) {
  const requiredDocCols = [
    'documentId',
    'documentType',
    'sourceFile',
    'sourceHash',
    'invoiceKey',
    'invoiceNumber',
    'shipmentCount',
    'totalPallets',
    'totalHaulingWeightKg',
    'status',
    'flags_object',
    'rawExtraction_object',
  ];
  for (const col of requiredDocCols) {
    assert.ok(docRow[col] !== undefined && docRow[col] !== null && docRow[col] !== '', `${label} C4 doc.${col} missing/null`);
  }

  for (let i = 0; i < shipRows.length; i++) {
    const s = shipRows[i];
    const exp = expected.shipments[i];
    const requiredShipCols = ['documentId', 'shipmentKey', 'shipmentDate', 'toCity', 'pallets', 'status', 'flags_object'];
    if (exp?.fromCity !== null && !exp?.fromCityOptional) requiredShipCols.push('fromCity');
    if (exp?.priceExVat !== null) requiredShipCols.push('priceExVat', 'priceIncVat', 'pricePerPalletExVat');
    if (exp?.haulingWeightKg !== null) requiredShipCols.push('haulingWeightKg');
    if (exp?.priceExVat !== null && exp?.haulingWeightKg !== null) requiredShipCols.push('pricePerKgExVat');
    for (const col of requiredShipCols) {
      assert.ok(s[col] !== undefined && s[col] !== null && s[col] !== '', `${label} C4 shipment[${i}].${col} missing/null`);
    }
  }
}

function assertMatchesFixture(docRow, shipRows, expected, label) {
  const expDoc = expected.document;
  assert.equal(docRow.invoiceNumber, expDoc.invoiceNumber, `${label} invoiceNumber`);
  if (expDoc.invoiceDate !== undefined) {
    const actInvDate = docRow.invoiceDate ? String(docRow.invoiceDate).slice(0, 10) : null;
    assert.equal(actInvDate, expDoc.invoiceDate, `${label} invoiceDate`);
  }
  assert.equal(docRow.shipmentCount, expDoc.shipmentCount, `${label} shipmentCount`);
  assert.equal(docRow.totalPallets, expDoc.totalPallets, `${label} totalPallets`);
  assert.equal(docRow.totalHaulingWeightKg, expDoc.totalHaulingWeightKg, `${label} totalHaulingWeightKg`);
  assert.equal(docRow.status, expDoc.status, `${label} status`);
  assert.equal(shipRows.length, expected.shipments.length, `${label} shipmentRows length`);

  const sortByIdOrDate = (rows) =>
    [...rows].sort((a, b) => String(a.shipmentId || a.toCity || '').localeCompare(String(b.shipmentId || b.toCity || '')));
  const actualSorted = sortByIdOrDate(shipRows);
  const expSorted = sortByIdOrDate(expected.shipments);

  for (let i = 0; i < expSorted.length; i++) {
    const act = actualSorted[i];
    const exp = expSorted[i];
    const tag = `${label} shipment[${i}]`;
    assert.equal(String(act.shipmentDate || '').slice(0, 10), exp.shipmentDate, `${tag} shipmentDate`);
    assert.equal(act.company ?? null, exp.company, `${tag} company`);
    if (exp.fromCityOptional) {
      assert.ok((act.fromCity ?? null) === exp.fromCity || (act.fromCity ?? null) === null, `${tag} fromCity`);
    } else {
      assert.equal(act.fromCity ?? null, exp.fromCity, `${tag} fromCity`);
    }
    assert.equal(act.toCity ?? null, exp.toCity, `${tag} toCity`);
    assert.equal(act.pallets, exp.pallets, `${tag} pallets`);
    assert.equal(act.haulingWeightKg ?? null, exp.haulingWeightKg, `${tag} haulingWeightKg`);
    if (exp.priceExVat === null) {
      assert.equal(act.priceExVat ?? null, null, `${tag} priceExVat`);
      assert.equal(act.priceIncVat ?? null, null, `${tag} priceIncVat`);
    } else {
      approxEqual(act.priceExVat, exp.priceExVat, 0.02, `${tag} priceExVat`);
      approxEqual(act.priceIncVat, exp.priceIncVat, 0.05, `${tag} priceIncVat`);
    }
  }

  const codes = collectFlagCodes(docRow, shipRows);
  for (const reqCode of expected.requiredFlagCodes || []) {
    assert.ok(codes.has(reqCode), `${label}: missing required flag ${reqCode}; got [${[...codes].join(', ')}]`);
  }
  for (const forbCode of expected.forbiddenFlagCodes || []) {
    assert.ok(!codes.has(forbCode), `${label}: forbidden flag ${forbCode} present`);
  }
}

async function fetchStoredRowsForHash(sourceHash) {
  const docs = await getAllRows(DOCUMENTS_TABLE_ID, 100);
  const matchingDocs = docs.filter((d) => d.sourceHash === sourceHash);
  assert.ok(matchingDocs.length > 0, `No documents row found in Data Table for sourceHash=${sourceHash}`);
  const nonDupDoc = matchingDocs.find((d) => d.status !== 'duplicate' && d.status !== 'failed') || matchingDocs.find((d) => d.status !== 'duplicate') || matchingDocs[0];
  const ships = await getAllRows(SHIPMENTS_TABLE_ID, 100);
  const matchingShips = ships.filter((s) => s.documentId === nonDupDoc.documentId);
  return { docRow: nonDupDoc, shipRows: matchingShips, allMatchingDocs: matchingDocs };
}

function buildMinimalEnergyBillPdf(outPath, customTitle = null) {
  const lines = customTitle ? [customTitle, 'Document ID: UNKNOWN-TEST-001', 'Note: Unconfigured type test'] : [
    'Vattenfall Kundservice AB',
    'Faktura / Energy Bill: EB-2026-0910',
    'Fakturadatum: 2026-10-05',
    'Period: 2026-09-01 - 2026-09-30',
    'Anlaggnings-ID / Meter point: 735999100001234567',
    'Forbrukning: 3500 kWh',
    'Summa exkl. moms: 4200.00 SEK',
    'Moms 25%: 1050.00 SEK',
    'Att betala inkl. moms: 5250.00 SEK',
  ];
  const streamOps = ['BT', '/F1 12 Tf', '50 750 Td', '18 TL'];
  for (const line of lines) {
    streamOps.push(`(${line.replace(/[()\\]/g, '\\$&')}) Tj T*`);
  }
  streamOps.push('ET');
  const stream = streamOps.join('\n');
  const objects = [
    '1 0 obj << /Type /Catalog /Pages 2 0 R >> endobj',
    '2 0 obj << /Type /Pages /Kids [3 0 R] /Count 1 >> endobj',
    '3 0 obj << /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Contents 4 0 R /Resources << /Font << /F1 5 0 R >> >> >> endobj',
    `4 0 obj << /Length ${Buffer.byteLength(stream)} >> stream\n${stream}\nendstream endobj`,
    '5 0 obj << /Type /Font /Subtype /Type1 /BaseFont /Helvetica >> endobj',
  ];
  let pdf = '%PDF-1.4\n';
  const offsets = [0];
  for (const obj of objects) {
    offsets.push(Buffer.byteLength(pdf));
    pdf += obj + '\n';
  }
  const xrefPos = Buffer.byteLength(pdf);
  pdf += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`;
  for (let i = 1; i <= objects.length; i++) {
    pdf += String(offsets[i]).padStart(10, '0') + ' 00000 n \n';
  }
  pdf += `trailer << /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xrefPos}\n%%EOF\n`;
  fs.writeFileSync(outPath, pdf);
}

// ---------------------------------------------------------------------------
// Scenarios
// ---------------------------------------------------------------------------

async function runInvoiceScenario(sampleFile, expectedFile, label) {
  const filePath = path.join(SAMPLES_DIR, sampleFile);
  const expected = readJson(path.join(FIXTURES_DIR, expectedFile));
  const { executionId, sourceHash, validateOut } = await submitAndWait({
    filePath,
    fileName: sampleFile,
    mimeType: 'image/png',
    documentType: 'transport_invoice',
  });
  console.log(`Execution ${executionId} succeeded; verifying Validate node + Data Tables...`);
  if (validateOut?.documentRow) {
    assertMatchesFixture(validateOut.documentRow, validateOut.shipmentRows, expected, `${label} (node)`);
  }
  const { docRow, shipRows } = await fetchStoredRowsForHash(sourceHash);
  assertMatchesFixture(docRow, shipRows, expected, `${label} (Data Table)`);
  assertDataTableColumnsPopulated(docRow, shipRows, expected, label);
  console.log(`PASS  ${label} (exec=${executionId}, docId=${docRow.documentId}, shipments=${shipRows.length})`);
}

async function runInvoice1Pdf() {
  const srcPng = path.join(SAMPLES_DIR, 'Invoice example 1.png');
  const tmpPdf = `/tmp/matmissionen-inv1-${Date.now()}.pdf`;
  const expected = readJson(path.join(FIXTURES_DIR, 'invoice-1.expected.json'));
  try {
    execFileSync('sips', ['-s', 'format', 'pdf', srcPng, '--out', tmpPdf], { stdio: 'pipe' });
    const { executionId, sourceHash, validateOut } = await submitAndWait({
      filePath: tmpPdf,
      fileName: 'Invoice example 1.pdf',
      mimeType: 'application/pdf',
      documentType: 'transport_invoice',
    });
    if (validateOut?.documentRow) {
      assertMatchesFixture(validateOut.documentRow, validateOut.shipmentRows, expected, 'C1 invoice-1-pdf (node)');
    }
    const { docRow, shipRows } = await fetchStoredRowsForHash(sourceHash);
    assertMatchesFixture(docRow, shipRows, expected, 'C1 invoice-1-pdf (Data Table)');
    console.log(`PASS  C1 invoice-1-pdf (exec=${executionId}, docId=${docRow.documentId})`);
  } finally {
    if (fs.existsSync(tmpPdf)) fs.unlinkSync(tmpPdf);
  }
}

async function runDuplicateScenario() {
  const sampleFile = 'Invoice example 3.png';
  const filePath = path.join(SAMPLES_DIR, sampleFile);
  const buf = fs.readFileSync(filePath);
  const hash = crypto.createHash('sha256').update(buf).digest('hex');

  let docsBefore = await getAllRows(DOCUMENTS_TABLE_ID, 100);
  if (!docsBefore.some((d) => d.sourceHash === hash)) {
    console.log('Invoice 3 not stored yet; uploading first copy before duplicate test...');
    await submitAndWait({ filePath, fileName: sampleFile, mimeType: 'image/png', documentType: 'transport_invoice' });
    docsBefore = await getAllRows(DOCUMENTS_TABLE_ID, 100);
  }
  const shipsBefore = await getAllRows(SHIPMENTS_TABLE_ID, 100);

  const { executionId } = await submitAndWait({
    filePath,
    fileName: sampleFile,
    mimeType: 'image/png',
    documentType: 'transport_invoice',
  });

  const docsAfter = await getAllRows(DOCUMENTS_TABLE_ID, 100);
  const shipsAfter = await getAllRows(SHIPMENTS_TABLE_ID, 100);

  assert.equal(docsAfter.length, docsBefore.length + 1, 'H4: exactly 1 duplicate document row must be added');
  assert.equal(shipsAfter.length, shipsBefore.length, 'H4: 0 new shipments must be added on duplicate');

  const dupRows = docsAfter.filter((d) => d.sourceHash === hash && d.status === 'duplicate');
  assert.ok(dupRows.length >= 1, 'H4: duplicate row with status="duplicate" must exist');
  const latestDup = dupRows[dupRows.length - 1];
  const dupCodes = new Set(parseFlags(latestDup.flags_object).map((f) => f.code));
  assert.ok(dupCodes.has('DUPLICATE_DOCUMENT'), 'H4: duplicate row must carry DUPLICATE_DOCUMENT flag');
  console.log(`PASS  H4 duplicate (exec=${executionId}, docs +1 duplicate, shipments +0)`);
}

async function runUnknownTypeScenario() {
  const types = await getAllRows(DOC_TYPES_TABLE_ID, 100);
  const hasEnergy = types.some((t) => t.typeKey === 'energy_bill');
  if (hasEnergy) {
    console.log('SKIP  C7 unknown-type (energy_bill is already seeded in document_types; form dropdown has no unconfigured option)');
    return;
  }
  const shipsBefore = await getAllRows(SHIPMENTS_TABLE_ID, 100);
  const tmpUnknown = `/tmp/unknown-type-${Date.now()}.pdf`;
  try {
    buildMinimalEnergyBillPdf(tmpUnknown, 'Unconfigured Document Type Probe');
    const { executionId, sourceHash, validateOut } = await submitAndWait({
      filePath: tmpUnknown,
      fileName: 'unknown-type-test.pdf',
      mimeType: 'application/pdf',
      documentType: 'energy_bill',
    });
    const shipsAfter = await getAllRows(SHIPMENTS_TABLE_ID, 100);
    assert.equal(shipsAfter.length, shipsBefore.length, 'C7: unknown type must add 0 shipments');
    if (validateOut?.documentRow) {
      const codes = collectFlagCodes(validateOut.documentRow, validateOut.shipmentRows);
      assert.ok(codes.has('UNKNOWN_DOCUMENT_TYPE'), 'C7: UNKNOWN_DOCUMENT_TYPE flag required');
    } else {
      const { docRow } = await fetchStoredRowsForHash(sourceHash);
      const codes = collectFlagCodes(docRow, []);
      assert.ok(codes.has('UNKNOWN_DOCUMENT_TYPE'), 'C7: UNKNOWN_DOCUMENT_TYPE flag required');
    }
    console.log(`PASS  C7 unknown-type (exec=${executionId}, 0 new shipments, UNKNOWN_DOCUMENT_TYPE)`);
  } finally {
    if (fs.existsSync(tmpUnknown)) fs.unlinkSync(tmpUnknown);
  }
}

async function runEnergyBillScenario() {
  const types = await getAllRows(DOC_TYPES_TABLE_ID, 100);
  const hasEnergy = types.some((t) => t.typeKey === 'energy_bill' && t.enabled !== false);
  if (!hasEnergy) {
    console.log('SKIP  Slice 5 energy-bill (energy_bill config row not seeded in document_types yet)');
    return;
  }
  const expected = readJson(path.join(FIXTURES_DIR, 'energy-bill.expected.json'));
  const tmpPdf = opts.file ? null : `/tmp/matmissionen-energy-bill-${Date.now()}.pdf`;
  const targetFile = opts.file || tmpPdf;
  const shipsBefore = await getAllRows(SHIPMENTS_TABLE_ID, 100);
  try {
    if (tmpPdf) buildMinimalEnergyBillPdf(tmpPdf);
    const ext = path.extname(targetFile).toLowerCase();
    const mimeType = ext === '.pdf' ? 'application/pdf' : 'image/png';
    const { executionId, sourceHash, validateOut } = await submitAndWait({
      filePath: targetFile,
      fileName: path.basename(targetFile),
      mimeType,
      documentType: 'energy_bill',
    });
    const shipsAfter = await getAllRows(SHIPMENTS_TABLE_ID, 100);
    assert.equal(shipsAfter.length, shipsBefore.length, 'Slice 5 energy-bill must add 0 transport shipments');
    const doc = validateOut?.documentRow || (await fetchStoredRowsForHash(sourceHash)).docRow;
    assert.equal(doc.documentType, 'energy_bill');
    assert.equal(doc.invoiceNumber, expected.document.invoiceNumber);
    assert.equal(doc.status, expected.document.status);
    assert.equal(doc.shipmentCount, 0);
    approxEqual(doc.printedTotalExVat, expected.document.printedTotalExVat, 0.01, 'energy printedTotalExVat');
    approxEqual(doc.printedTotalIncVat, expected.document.printedTotalIncVat, 0.01, 'energy printedTotalIncVat');
    const rawEx = typeof doc.rawExtraction_object === 'string' ? JSON.parse(doc.rawExtraction_object) : (doc.rawExtraction_object || {});
    assert.equal(Number(rawEx.kwh ?? rawEx.kWh), expected.energyDetails.kwh, 'energy kwh');
    const codes = collectFlagCodes(doc, []);
    for (const f of expected.forbiddenFlagCodes || []) {
      assert.ok(!codes.has(f), `energy-bill: forbidden flag ${f} present`);
    }
    console.log(`PASS  Slice 5 energy-bill (exec=${executionId}, invoiceNumber=${doc.invoiceNumber}, kwh=${rawEx.kwh ?? rawEx.kWh})`);
  } finally {
    if (tmpPdf && fs.existsSync(tmpPdf)) fs.unlinkSync(tmpPdf);
  }
}

async function main() {
  switch (opts.target) {
    case 'invoice-1':
      await runInvoiceScenario('Invoice example 1.png', 'invoice-1.expected.json', 'H1 invoice-1');
      break;
    case 'invoice-2':
      await runInvoiceScenario('Invoice example 2.png', 'invoice-2.expected.json', 'H2 invoice-2');
      break;
    case 'invoice-3':
      await runInvoiceScenario('Invoice example 3.png', 'invoice-3.expected.json', 'H3 invoice-3');
      break;
    case 'invoice-1-pdf':
      await runInvoice1Pdf();
      break;
    case 'duplicate':
      await runDuplicateScenario();
      break;
    case 'unknown-type':
      await runUnknownTypeScenario();
      break;
    case 'energy-bill':
      await runEnergyBillScenario();
      break;
    case 'all':
      await runInvoiceScenario('Invoice example 1.png', 'invoice-1.expected.json', 'H1 invoice-1');
      await runInvoiceScenario('Invoice example 2.png', 'invoice-2.expected.json', 'H2 invoice-2');
      await runInvoiceScenario('Invoice example 3.png', 'invoice-3.expected.json', 'H3 invoice-3');
      await runInvoice1Pdf();
      await runDuplicateScenario();
      await runUnknownTypeScenario();
      break;
  }
}

main().catch((err) => {
  console.error(`FAIL  ${err.stack || err.message}`);
  process.exit(1);
});
