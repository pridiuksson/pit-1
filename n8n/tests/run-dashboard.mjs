#!/usr/bin/env node
/**
 * E2E test runner for Matmissionen stats dashboard (`02-stats-dashboard`).
 *
 * Fetches HTML, ?format=json, and ?format=csv from the live webhook, compares
 * against the live Data Tables via MCP, and verifies H5 + Slice 4 quality/insights.
 *
 * Usage:
 *   node n8n/tests/run-dashboard.mjs [--url URL] [--batch-id ID] [--allow-partial]
 */

import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '../..');

const PROJECT_ID = 'T620xqWFNre1UVwf';
const DOCUMENTS_TABLE_ID = 'HJDH1Frpj235Z3IH';
const SHIPMENTS_TABLE_ID = 'RCNYmk0aPPU0gNJj';
const MCP_URL = 'https://matmissionen.app.n8n.cloud/mcp-server/http';

const EXPECTED_CSV_HEADERS = [
  'Date of shipment',
  'Company',
  'From',
  'To',
  'Booked at',
  'Haulage contractor',
  'No. of pallets',
  'Hauling weight',
  'Price excluding VAT',
  'Price including VAT',
  'Price per pallet ex VAT',
  'Price per Hauling KG ex VAT',
  'Document ID',
  'Invoice number',
  'Status',
  'Flags',
];

function parseCli(argv) {
  const opts = {
    url: 'https://matmissionen.app.n8n.cloud/webhook/matmissionen/stats',
    batchId: null,
    allowPartial: false,
  };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--url') opts.url = argv[++i];
    else if (a === '--batch-id') opts.batchId = argv[++i];
    else if (a === '--allow-partial') opts.allowPartial = true;
  }
  return opts;
}

const opts = parseCli(process.argv.slice(2));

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

async function getAllRows(dataTableId, limit = 100) {
  const res = await mcpCall('get_data_table_rows', {
    projectId: PROJECT_ID,
    dataTableId,
    limit,
  });
  return res.rows ?? res.data ?? [];
}

function parseCsv(text) {
  const rows = [];
  let row = [];
  let field = '';
  let inQuotes = false;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (inQuotes) {
      if (ch === '"') {
        if (text[i + 1] === '"') {
          field += '"';
          i += 1;
        } else {
          inQuotes = false;
        }
      } else {
        field += ch;
      }
    } else if (ch === '"') {
      inQuotes = true;
    } else if (ch === ',') {
      row.push(field);
      field = '';
    } else if (ch === '\r') {
      continue;
    } else if (ch === '\n') {
      row.push(field);
      rows.push(row);
      row = [];
      field = '';
    } else {
      field += ch;
    }
  }
  if (field.length > 0 || row.length > 0) {
    row.push(field);
    rows.push(row);
  }
  return rows.filter((r) => !(r.length === 1 && r[0] === ''));
}

function approxEqual(actual, expected, tol = 0.02, label = 'value') {
  assert.equal(typeof actual, 'number', `${label}: expected number, got ${typeof actual} (${actual})`);
  assert.ok(Number.isFinite(actual), `${label}: expected finite number, got ${actual}`);
  assert.ok(Math.abs(actual - expected) <= tol, `${label}: expected ${expected} (±${tol}), got ${actual}`);
}

function fmtInt(n) {
  return Math.round(n).toString().replace(/\B(?=(\d{3})+(?!\d))/g, ',');
}

function withParams(baseUrl, params) {
  const u = new URL(baseUrl);
  for (const [k, v] of Object.entries(params)) {
    if (v !== null && v !== undefined && v !== '') u.searchParams.set(k, v);
  }
  return u.toString();
}

async function fetchEndpoint(url) {
  const res = await fetch(url);
  const body = await res.text();
  assert.equal(res.status, 200, `GET ${url} returned HTTP ${res.status}: ${body.slice(0, 300)}`);
  return { status: res.status, headers: res.headers, body };
}

async function main() {
  const baseParams = opts.batchId ? { batchId: opts.batchId } : {};

  // 1. Fetch JSON
  const jsonUrl = withParams(opts.url, { ...baseParams, format: 'json' });
  const jsonRes = await fetchEndpoint(jsonUrl);
  const stats = JSON.parse(jsonRes.body);
  assert.ok(!jsonRes.body.includes('NaN'), 'JSON response must not contain NaN');
  console.log(`PASS  GET ?format=json (docs=${stats.documents}, shipments=${stats.shipments}, pallets=${stats.pallets}, kg=${stats.haulingWeightKg})`);

  // 2. Fetch HTML & verify H5 consistency
  const htmlUrl = withParams(opts.url, baseParams);
  const htmlRes = await fetchEndpoint(htmlUrl);
  assert.ok(htmlRes.body.length > 200, 'HTML body must be non-empty');
  for (const heading of ['By Destination City', 'By Origin City', 'Supplier Quality', 'Carrier Quality', 'Flags by Code']) {
    assert.ok(htmlRes.body.includes(heading), `HTML missing heading "${heading}"`);
  }
  assert.ok(htmlRes.body.includes(fmtInt(stats.shipments)), `HTML missing shipment count ${fmtInt(stats.shipments)}`);
  assert.ok(htmlRes.body.includes(fmtInt(stats.pallets)), `HTML missing pallet count ${fmtInt(stats.pallets)}`);
  console.log(`PASS  GET HTML (${htmlRes.body.length} bytes, headings & KPI numbers present)`);

  // 3. Fetch CSV & verify exact 16-column header, row count, safe quoting, H5 totals
  const csvUrl = withParams(opts.url, { ...baseParams, format: 'csv' });
  const csvRes = await fetchEndpoint(csvUrl);
  const csvRows = parseCsv(csvRes.body);
  assert.ok(csvRows.length >= 1, 'CSV must have header row');
  assert.deepEqual(csvRows[0], EXPECTED_CSV_HEADERS, 'CSV header must match exact 16 Excel+audit columns');
  const dataRows = csvRows.slice(1);
  assert.equal(dataRows.length, stats.shipments, `CSV row count (${dataRows.length}) must match JSON shipments (${stats.shipments})`);

  let csvPallets = 0;
  let csvKg = 0;
  let csvExVat = 0;
  let csvIncVat = 0;
  for (let r = 0; r < dataRows.length; r++) {
    const row = dataRows[r];
    assert.equal(row.length, 16, `CSV row ${r + 1} must have 16 columns`);
    for (let c = 0; c < row.length; c++) {
      const cell = row[c];
      if (cell.length > 0 && ['=', '+', '-', '@'].includes(cell[0])) {
        assert.fail(`CSV row ${r + 1} col ${c} has unescaped formula prefix: ${cell}`);
      }
    }
    if (row[6]) csvPallets += Number(row[6]);
    if (row[7]) csvKg += Number(row[7]);
    if (row[8]) csvExVat += Number(row[8]);
    if (row[9]) csvIncVat += Number(row[9]);
  }
  approxEqual(csvPallets, stats.pallets, 0.01, 'H5 CSV vs JSON pallets');
  approxEqual(csvKg, stats.haulingWeightKg, 0.01, 'H5 CSV vs JSON haulingWeightKg');
  approxEqual(csvExVat, stats.priceExVat, 0.02, 'H5 CSV vs JSON priceExVat');
  approxEqual(csvIncVat, stats.priceIncVat, 0.05, 'H5 CSV vs JSON priceIncVat');
  console.log(`PASS  GET ?format=csv (16-col header, ${dataRows.length} rows, totals & formula guard verified)`);

  // 4. Compare against Data Tables via MCP
  const dtDocs = await getAllRows(DOCUMENTS_TABLE_ID, 100);
  const dtShips = await getAllRows(SHIPMENTS_TABLE_ID, 100);
  const scopedDocs = opts.batchId ? dtDocs.filter((d) => String(d.batchId || '') === opts.batchId) : dtDocs;
  const activeTransportDocs = scopedDocs.filter(
    (d) => d.status !== 'duplicate' && d.status !== 'failed' && (d.documentType || 'transport_invoice') === 'transport_invoice',
  );
  const activeDocIds = new Set(activeTransportDocs.map((d) => d.documentId));
  const activeShips = dtShips.filter((s) => s.status !== 'duplicate' && activeDocIds.has(s.documentId));

  assert.equal(stats.documents, activeTransportDocs.length, 'JSON documents count matches Data Table');
  assert.equal(stats.shipments, activeShips.length, 'JSON shipments count matches Data Table');
  const dtPallets = activeShips.reduce((s, r) => s + (Number(r.pallets) || 0), 0);
  const dtKg = activeShips.reduce((s, r) => s + (Number(r.haulingWeightKg) || 0), 0);
  const dtEx = activeShips.reduce((s, r) => s + (Number(r.priceExVat) || 0), 0);
  assert.equal(stats.pallets, dtPallets, 'JSON pallets matches Data Table');
  assert.equal(stats.haulingWeightKg, dtKg, 'JSON haulingWeightKg matches Data Table');
  approxEqual(stats.priceExVat, dtEx, 0.02, 'JSON priceExVat matches Data Table');
  console.log('PASS  Data Table parity (JSON matches live documents & shipments tables)');

  // 5. Slice 4 structure checks
  assert.ok(Array.isArray(stats.byCompany), 'byCompany must be an array');
  assert.ok(Array.isArray(stats.byBookedAt), 'byBookedAt must be an array');
  assert.ok(Array.isArray(stats.insights), 'insights must be an array');
  console.log(`PASS  Slice 4 structure (byCompany=${stats.byCompany.length}, byBookedAt=${stats.byBookedAt.length}, insights=${stats.insights.length})`);

  // 6. Acceptance headline (§0) + Slice 4 content assertions when 3 invoices are loaded (or required)
  if (!opts.allowPartial) {
    assert.equal(stats.documents, 3, 'Acceptance headline requires 3 active transport documents');
    assert.equal(stats.shipments, 10, 'Acceptance headline requires 10 shipments');
    assert.equal(stats.pallets, 25, 'Acceptance headline requires 25 pallets');
    assert.equal(stats.haulingWeightKg, 14660, 'Acceptance headline requires 14,660 hauling kg');
    approxEqual(stats.priceExVat, 25493.6, 0.02, 'Acceptance headline ex VAT');
    approxEqual(stats.priceIncVat, 31867.0, 0.05, 'Acceptance headline inc VAT');
    approxEqual(stats.costPerPalletExVat, 1108.42, 0.02, 'Acceptance headline cost/pallet');
    approxEqual(stats.costPerKgExVat, 1.6878, 0.0005, 'Acceptance headline cost/kg');
    assert.equal(stats.coverage?.palletCostedRows, 9, 'Coverage cost/pallet 9/10');
    assert.equal(stats.coverage?.kgCostedRows, 7, 'Coverage cost/kg 7/10');

    const companyNames = new Set(stats.byCompany.map((c) => c.supplier));
    assert.ok(companyNames.has('Supplier A'), 'byCompany includes Supplier A');
    assert.ok(companyNames.has('Internal / unspecified'), 'byCompany includes Internal / unspecified');
    const insightsText = stats.insights.join(' | ').toLowerCase();
    assert.ok(insightsText.includes('supplier a'), 'Insights include Supplier A');
    assert.ok(insightsText.includes('100248696'), 'Insights include 100248696');
    assert.ok(insightsText.includes('vat'), 'Insights include VAT consistency');
    assert.ok(insightsText.includes('2026-03-06'), 'Insights include 2026-03-06 outlier');
    assert.ok(insightsText.includes('cost over time:'), 'Insights include cost over time trend');
    if (stats.energy && stats.energy.documents > 0) {
      assert.equal(stats.energy.documents, 1, 'Slice 5 energy documents = 1');
      assert.equal(stats.energy.totalKwh, 3500, 'Slice 5 energy totalKwh = 3500');
      approxEqual(stats.energy.totalExVat, 4200, 0.02, 'Slice 5 energy totalExVat');
      approxEqual(stats.energy.totalIncVat, 5250, 0.02, 'Slice 5 energy totalIncVat');
    }
    console.log('PASS  §0 Acceptance headline, Slice 4 quality/insights, and Slice 5 energy check match');
  }
}

main().catch((err) => {
  console.error(`FAIL  ${err.stack || err.message}`);
  process.exit(1);
});
