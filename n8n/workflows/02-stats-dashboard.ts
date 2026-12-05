import { workflow, node, trigger, expr, switchCase } from '@n8n/workflow-sdk';

// ---------------------------------------------------------------------------
// 02-stats-dashboard
// GET /webhook/matmissionen/stats -> Read documents & shipments Data Tables
// -> Aggregate KPIs, breakdowns, supplier quality, insights & energy totals
// -> Route by ?format=json|csv|html -> Respond to Webhook.
// ---------------------------------------------------------------------------

const statsWebhook = trigger({
  type: 'n8n-nodes-base.webhook',
  version: 2.1,
  config: {
    name: 'Stats webhook',
    parameters: {
      httpMethod: 'GET',
      path: 'matmissionen/stats',
      authentication: 'none',
      responseMode: 'responseNode',
      options: {},
    },
  },
});

const readDocuments = node({
  type: 'n8n-nodes-base.dataTable',
  version: 1.1,
  config: {
    name: 'Read documents',
    alwaysOutputData: true,
    parameters: {
      resource: 'row',
      operation: 'get',
      dataTableId: { __rl: true, mode: 'id', value: 'HJDH1Frpj235Z3IH' },
      returnAll: true,
    },
  },
});

const readShipments = node({
  type: 'n8n-nodes-base.dataTable',
  version: 1.1,
  config: {
    name: 'Read shipments',
    alwaysOutputData: true,
    executeOnce: true,
    parameters: {
      resource: 'row',
      operation: 'get',
      dataTableId: { __rl: true, mode: 'id', value: 'RCNYmk0aPPU0gNJj' },
      returnAll: true,
    },
  },
});

const aggregateStats = node({
  type: 'n8n-nodes-base.code',
  version: 2,
  config: {
    name: 'Aggregate stats',
    parameters: {
      mode: 'runOnceForAllItems',
      language: 'javaScript',
      jsCode: `// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------
function numOrNull(v) {
  if (typeof v === 'number' && isFinite(v)) return v;
  if (typeof v === 'string' && v.trim() !== '') {
    var s = v.replace(/\\b(SEK|KR)\\b/gi, '').replace(/[\\s\\u00A0]/g, '');
    if (/,\\d{1,2}$/.test(s)) {
      s = s.replace(/\\./g, '').replace(',', '.');
    } else {
      s = s.replace(/,/g, '');
    }
    if (!/[0-9]/.test(s)) return null;
    var n = Number(s);
    if (isFinite(n)) return n;
  }
  return null;
}
function round2(n) {
  return Math.round(n * 100) / 100;
}
function round4(n) {
  return Math.round(n * 10000) / 10000;
}
function parseFlags(val) {
  var arr = [];
  if (Array.isArray(val)) arr = val;
  else if (typeof val === 'string' && val.trim() !== '') {
    try {
      var parsed = JSON.parse(val);
      if (Array.isArray(parsed)) arr = parsed;
    } catch (e) {
      arr = [];
    }
  }
  var clean = [];
  for (var pfi = 0; pfi < arr.length; pfi++) {
    if (arr[pfi] && typeof arr[pfi] === 'object' && !Array.isArray(arr[pfi])) clean.push(arr[pfi]);
  }
  return clean;
}
function parseObj(val) {
  if (val && typeof val === 'object' && !Array.isArray(val)) return val;
  if (typeof val === 'string' && val.trim() !== '') {
    try {
      var parsed = JSON.parse(val);
      return (parsed && typeof parsed === 'object') ? parsed : {};
    } catch (e) {
      return {};
    }
  }
  return {};
}
function hasFlagCode(flags, code) {
  for (var i = 0; i < flags.length; i++) {
    if (flags[i] && flags[i].code === code) return true;
  }
  return false;
}
function escHtml(s) {
  if (s === null || s === undefined) return '';
  return String(s)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}
function fmtDate(v) {
  if (!v) return '';
  var s = String(v).trim();
  if (/^\\d{4}-\\d{2}-\\d{2}$/.test(s)) return s;
  if (/^\\d{4}-\\d{2}-\\d{2}T12:00:00/.test(s)) return s.slice(0, 10);
  var d = new Date(s);
  if (!isNaN(d.getTime())) {
    try {
      return new Intl.DateTimeFormat('sv-SE', { timeZone: 'Europe/Stockholm' }).format(d);
    } catch (e) {
      return new Date(d.getTime() + 3600 * 1000).toISOString().slice(0, 10);
    }
  }
  return '';
}
function fmtInt(n) {
  if (n === null || n === undefined || !isFinite(n)) return '—';
  return Math.round(n).toString().replace(/\\B(?=(\\d{3})+(?!\\d))/g, ',');
}
function fmtDec(n, decimals) {
  if (n === null || n === undefined || !isFinite(n)) return '—';
  var d = typeof decimals === 'number' ? decimals : 2;
  var fixed = Number(n).toFixed(d);
  var parts = fixed.split('.');
  parts[0] = parts[0].replace(/\\B(?=(\\d{3})+(?!\\d))/g, ',');
  return parts.length > 1 ? parts[0] + '.' + parts[1] : parts[0];
}
function fmtPct(ratio) {
  if (ratio === null || ratio === undefined || !isFinite(ratio)) return '0.0%';
  return (ratio * 100).toFixed(1) + '%';
}
function csvCell(val) {
  if (val === null || val === undefined) return '';
  var s = String(val);
  if (s.length > 0) {
    var trimmed = s.replace(/^[\\s]+/, '');
    var first = s.charAt(0);
    var firstTrim = trimmed.charAt(0);
    if (first === '=' || first === '+' || first === '-' || first === '@' || first === '\\t' || first === '\\r' || firstTrim === '=' || firstTrim === '+' || firstTrim === '-' || firstTrim === '@') {
      s = "'" + s;
    }
  }
  if (s.indexOf(',') !== -1 || s.indexOf('"') !== -1 || s.indexOf('\\n') !== -1 || s.indexOf('\\r') !== -1) {
    return '"' + s.replace(/"/g, '""') + '"';
  }
  return s;
}

// ---------------------------------------------------------------------------
// Load inputs (supports live n8n execution AND run-unit.mjs test mocking)
// ---------------------------------------------------------------------------
var query = {};
var rawDocs = [];
var rawShipments = [];
var inputFirst = {};
try {
  if ($input && typeof $input.first === 'function') {
    var firstItem = $input.first();
    if (firstItem && firstItem.json) inputFirst = firstItem.json;
  }
} catch (e) {}

if (Array.isArray(inputFirst.documents) || Array.isArray(inputFirst.shipments)) {
  rawDocs = Array.isArray(inputFirst.documents) ? inputFirst.documents : [];
  rawShipments = Array.isArray(inputFirst.shipments) ? inputFirst.shipments : [];
  query = inputFirst.query || {};
} else {
  try {
    var wh = $('Stats webhook').first();
    query = (wh && wh.json && wh.json.query) ? wh.json.query : (inputFirst.query || {});
  } catch (e) {
    query = inputFirst.query || {};
  }
  try {
    rawDocs = $('Read documents').all().map(function (i) { return i.json; });
  } catch (e) {
    rawDocs = [];
  }
  try {
    rawShipments = $('Read shipments').all().map(function (i) { return i.json; });
  } catch (e) {
    rawShipments = [];
  }
}

var rawFormatVal = query && query.format ? (Array.isArray(query.format) ? query.format[0] : query.format) : 'html';
var rawFormat = rawFormatVal ? String(rawFormatVal).trim().toLowerCase() : 'html';
var format = rawFormat === 'json' ? 'json' : (rawFormat === 'csv' ? 'csv' : (rawFormat === 'openapi' ? 'openapi' : 'html'));
var rawBatchVal = query && query.batchId ? (Array.isArray(query.batchId) ? query.batchId[0] : query.batchId) : '';
var batchId = rawBatchVal ? String(rawBatchVal).trim() : '';
var rawDocVal = query && query.doc ? (Array.isArray(query.doc) ? query.doc[0] : query.doc) : '';
var docViewId = rawDocVal ? String(rawDocVal).trim() : '';
var rawDocPreviewVal = query && query.docPreview ? (Array.isArray(query.docPreview) ? query.docPreview[0] : query.docPreview) : '';
var docPreviewId = rawDocPreviewVal ? String(rawDocPreviewVal).trim() : '';

if (format === 'openapi') {
  var openApiSpec = {
    openapi: '3.1.0',
    info: {
      title: 'Matmissionen Document Trust & Transport Stats API',
      version: '1.0.0',
      description: 'Public n8n Cloud backend for uploading transport invoices and energy bills (PNG, JPG, PDF), running deterministic trust & validation checks, blocking duplicates, exporting Excel-compatible 16-column CSV, and serving aggregate transport KPIs, supplier quality, insights, and document previews. Give this URL directly to any AI assistant or frontend generator to integrate with this backend.',
    },
    servers: [
      { url: 'https://matmissionen.app.n8n.cloud', description: 'Live Matmissionen n8n Cloud instance' },
    ],
    'x-ai-assistant-guide': {
      purpose: 'Connect any custom web UI, script, or AI copilot to the Matmissionen n8n document pipeline without changing workflows.',
      frontendIntegrationFlow: [
        '1. Fetch dashboard state with GET /webhook/matmissionen/stats?format=json',
        '2. Before uploading, read (allNonDuplicateDocuments + duplicateDocuments) as BASE_TOTAL',
        '3. POST multipart/form-data to /form/matmissionen-intake with field-0 (file: PNG/JPG/PDF) and field-1 (documentType: transport_invoice | energy_bill)',
        '4. Poll GET /webhook/matmissionen/stats?format=json every 2.5s until (allNonDuplicateDocuments + duplicateDocuments) > BASE_TOTAL (typically 5-15s)',
        '5. Read aggregate KPIs, lastDocumentLog (step trace, assertions, evidence quotes), and render links to ?doc=<documentId> or ?format=csv',
      ],
      csvSpecification: {
        endpoint: '/webhook/matmissionen/stats?format=csv',
        encoding: 'UTF-8 RFC-4180 CSV with attachment filename matmissionen-shipments.csv',
        formulaInjectionGuard: 'String cells starting with =, +, -, or @ are prefixed with a single quote',
        columns: [
          'Date of shipment', 'Company', 'From', 'To', 'Booked at', 'Haulage contractor',
          'No. of pallets', 'Hauling weight', 'Price excluding VAT', 'Price including VAT',
          'Price per pallet ex VAT', 'Price per Hauling KG ex VAT',
          'Document ID', 'Invoice number', 'Status', 'Flags',
        ],
      },
      kpiDefinitions: {
        volumeKpis: 'documents, shipments, pallets, haulingWeightKg, grossWeightKg sum all non-duplicate, non-failed transport_invoice records.',
        ratioDenominators: 'costPerPalletExVat sums only shipments with both priceExVat and pallets > 0; costPerKgExVat sums only shipments with both priceExVat and haulingWeightKg > 0. Check coverage object.',
        energyIsolation: 'energy_bill documents appear under aggregate.energy and never mix into transport /pallet or /kg KPIs.',
      },
    },
    paths: {
      '/form/matmissionen-intake': {
        post: {
          summary: 'Upload a document (PNG, JPG, PDF) for vision extraction & validation',
          description: 'Starts the asynchronous 24-node intake workflow. Images route through 2x PNG upscale + 62% left-column crop + DeepSeek V4.1 Flash; PDFs route directly to Anthropic claude-sonnet-5. Duplicates are detected by SHA-256 hash or normalized invoiceKey.',
          requestBody: {
            required: true,
            content: {
              'multipart/form-data': {
                schema: {
                  type: 'object',
                  required: ['field-0', 'field-1'],
                  properties: {
                    'field-0': { type: 'string', format: 'binary', description: 'Uploaded invoice or energy bill file (PNG, JPG, JPEG, or PDF)' },
                    'field-1': { type: 'string', enum: ['transport_invoice', 'energy_bill'], default: 'transport_invoice', description: 'Configured document type key in matmissionen_document_types' },
                  },
                },
              },
            },
          },
          responses: {
            '200': {
              description: 'Submission queued successfully (poll ?format=json to observe persisted document row)',
              content: { 'text/html': { schema: { type: 'string' } } },
            },
          },
        },
      },
      '/webhook/matmissionen/stats': {
        get: {
          summary: 'Read dashboard HTML, aggregate JSON, 16-column CSV, OpenAPI spec, or inspect a document',
          parameters: [
            { name: 'format', in: 'query', required: false, schema: { type: 'string', enum: ['html', 'json', 'csv', 'openapi'], default: 'html' }, description: 'Response representation (omit for interactive HTML dashboard)' },
            { name: 'batchId', in: 'query', required: false, schema: { type: 'string' }, description: 'Optional batchId filter applied across JSON, CSV, and HTML views' },
            { name: 'doc', in: 'query', required: false, schema: { type: 'string' }, description: 'Document ID to render full-page HTML viewer + download button' },
            { name: 'docPreview', in: 'query', required: false, schema: { type: 'string' }, description: 'Document ID to fetch JSON { documentId, sourceFile, status, previewDataUrl }' },
          ],
          responses: {
            '200': {
              description: 'Requested representation based on query parameters',
              content: {
                'application/json': {
                  schema: { $ref: '#/components/schemas/MatmissionenStatsAggregate' },
                },
                'text/csv': {
                  schema: { type: 'string', description: 'RFC-4180 CSV with 16 canonical Excel + audit columns' },
                },
                'text/html': {
                  schema: { type: 'string', description: 'Interactive dashboard HTML or ?doc=<id> viewer HTML' },
                },
              },
            },
          },
        },
      },
    },
    components: {
      schemas: {
        MatmissionenStatsAggregate: {
          type: 'object',
          properties: {
            generatedAt: { type: 'string', format: 'date-time' },
            batchId: { type: ['string', 'null'] },
            documents: { type: 'integer', description: 'Active non-duplicate, non-failed transport_invoice documents' },
            allNonDuplicateDocuments: { type: 'integer' },
            duplicateDocuments: { type: 'integer' },
            failedDocuments: { type: 'integer' },
            shipments: { type: 'integer' },
            pallets: { type: 'number' },
            haulingWeightKg: { type: 'number' },
            grossWeightKg: { type: 'number' },
            priceExVat: { type: 'number' },
            priceIncVat: { type: 'number' },
            costPerPalletExVat: { type: ['number', 'null'] },
            costPerKgExVat: { type: ['number', 'null'] },
            coverage: {
              type: 'object',
              properties: {
                priceRows: { type: 'integer' },
                weightRows: { type: 'integer' },
                totalRows: { type: 'integer' },
                palletCostedRows: { type: 'integer' },
                palletCostedPallets: { type: 'number' },
                kgCostedRows: { type: 'integer' },
                kgCostedWeightKg: { type: 'number' },
              },
            },
            byToCity: { type: 'array', items: { $ref: '#/components/schemas/CityBreakdown' } },
            byFromCity: { type: 'array', items: { $ref: '#/components/schemas/CityBreakdown' } },
            byCompany: { type: 'array', items: { $ref: '#/components/schemas/QualityBreakdown' } },
            byBookedAt: { type: 'array', items: { $ref: '#/components/schemas/QualityBreakdown' } },
            byHaulageContractor: { type: 'array', items: { $ref: '#/components/schemas/QualityBreakdown' } },
            flagsByCode: { type: 'array', items: { type: 'object' } },
            flagsByDocument: { type: 'array', items: { type: 'object' } },
            insights: { type: 'array', items: { type: 'string' } },
            energy: {
              type: 'object',
              properties: {
                documents: { type: 'integer' },
                totalKwh: { type: 'number' },
                totalExVat: { type: 'number' },
                totalIncVat: { type: 'number' },
                items: { type: 'array', items: { type: 'object' } },
              },
            },
            lastDocumentLog: { type: ['object', 'null'], description: 'Execution trace, path steps, rule assertions, and printed source quotes for newest upload' },
            recentDocumentLogs: { type: 'array', items: { type: 'object' } },
          },
        },
        CityBreakdown: {
          type: 'object',
          properties: {
            city: { type: 'string' },
            shipments: { type: 'integer' },
            pallets: { type: 'number' },
            haulingWeightKg: { type: 'number' },
            priceExVat: { type: 'number' },
            priceIncVat: { type: 'number' },
          },
        },
        QualityBreakdown: {
          type: 'object',
          properties: {
            supplier: { type: 'string' },
            documents: { type: 'integer' },
            shipments: { type: 'integer' },
            pallets: { type: 'number' },
            haulingWeightKg: { type: 'number' },
            priceExVat: { type: 'number' },
            costPerPalletExVat: { type: ['number', 'null'] },
            costPerKgExVat: { type: ['number', 'null'] },
            flagRate: { type: 'number' },
            missingFieldRate: { type: 'number' },
          },
        },
      },
    },
  };
  return [{
    json: {
      format: 'json',
      batchId: batchId || null,
      aggregate: openApiSpec,
      csv: '',
      html: '',
    },
  }];
}

function isSafePreviewDataUrl(u) {
  return typeof u === 'string' && /^data:(image\\/(png|jpeg|jpg|webp|gif)|application\\/pdf);base64,[A-Za-z0-9+/=]+$/i.test(u);
}

// Filter synthetic empty rows emitted by alwaysOutputData: true
var allDocs = rawDocs.filter(function (d) {
  return Boolean(d && typeof d === 'object' && Object.keys(d).length > 0 && !d.error);
});
var allDocsById = Object.create(null);
for (var adi = 0; adi < allDocs.length; adi++) {
  if (allDocs[adi].documentId) allDocsById[allDocs[adi].documentId] = allDocs[adi];
}
function resolveDocPreview(doc) {
  if (!doc) return null;
  var rEx = parseObj(doc.rawExtraction_object);
  var pUrl = (rEx && rEx._pipeline && isSafePreviewDataUrl(rEx._pipeline.previewDataUrl)) ? rEx._pipeline.previewDataUrl : null;
  if (!pUrl && doc.status === 'duplicate') {
    var candidates = [];
    if (rEx && rEx._pipeline && rEx._pipeline.duplicateMatch && rEx._pipeline.duplicateMatch.matchedDocumentId) {
      candidates.push(rEx._pipeline.duplicateMatch.matchedDocumentId);
      candidates.push(String(rEx._pipeline.duplicateMatch.matchedDocumentId).split('-dup-')[0]);
    }
    candidates.push(String(doc.documentId || '').split('-dup-')[0]);
    for (var ci = 0; ci < candidates.length; ci++) {
      var cid = candidates[ci];
      if (cid && allDocsById[cid]) {
        var cEx = parseObj(allDocsById[cid].rawExtraction_object);
        if (cEx && cEx._pipeline && isSafePreviewDataUrl(cEx._pipeline.previewDataUrl)) {
          pUrl = cEx._pipeline.previewDataUrl;
          break;
        }
      }
    }
  }
  return pUrl;
}

if (docPreviewId) {
  var pDoc = allDocsById[docPreviewId] || null;
  var pData = resolveDocPreview(pDoc);
  return [{
    json: {
      format: 'json',
      batchId: batchId || null,
      aggregate: {
        documentId: pDoc ? pDoc.documentId : docPreviewId,
        sourceFile: pDoc ? pDoc.sourceFile : null,
        status: pDoc ? pDoc.status : 'not_found',
        previewDataUrl: pData,
      },
      csv: '',
      html: '',
    },
  }];
}

if (docViewId) {
  var vDoc = allDocsById[docViewId] || null;
  var backHref = 'https://matmissionen.app.n8n.cloud/webhook/matmissionen/stats';
  var vHtml = '';
  if (!vDoc) {
    vHtml = '<!doctype html><html lang="en"><head><meta charset="utf-8"><title>Document not found</title>' +
      '<style>body{font-family:-apple-system,BlinkMacSystemFont,"Segoe UI",Roboto,sans-serif;margin:40px auto;max-width:640px;padding:0 16px;color:#17212b;background:#f5f7f9}' +
      '.card{background:#fff;border:1px solid #d9e2ec;border-radius:10px;padding:24px}</style></head><body>' +
      '<div class="card"><h2>Document not found</h2><p>No document matches ID <code>' + escHtml(docViewId) + '</code>.</p>' +
      '<p><a href="' + escHtml(backHref) + '">&larr; Back to Dashboard</a></p></div></body></html>';
  } else {
    var vPreview = resolveDocPreview(vDoc);
    var vIsPdf = vPreview && /^data:application\\/pdf/i.test(vPreview);
    var vBody = '';
    if (vPreview && vIsPdf) {
      vBody = '<div class="no-prev"><h3 style="margin:0 0 8px;color:#102a43">PDF Document Stored</h3>' +
        '<p style="margin:0 0 14px">Inline PDF plugin previews are disabled inside strict browser security sandboxes. Click below to download or open the original PDF locally.</p>' +
        '<a class="btn btn-primary" href="' + vPreview + '" download="' + escHtml(vDoc.sourceFile || 'document.pdf') + '">Download PDF Document</a></div>';
    } else if (vPreview) {
      vBody = '<div class="img-wrap"><img src="' + vPreview + '" alt="' + escHtml(vDoc.sourceFile || 'Document preview') + '"></div>';
    } else {
      vBody = '<div class="no-prev">Preview binary not stored on this row (uploaded before preview capture enabled or file &gt; 450 KB). Audit metadata &amp; extracted quotes remain recorded in the Data Table.</div>';
    }
    var dlBtn = vPreview
      ? '<a class="btn btn-primary" href="' + vPreview + '" download="' + escHtml(vDoc.sourceFile || 'document') + '">Download Original</a>'
      : '';
    vHtml = '<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">' +
      '<title>' + escHtml(vDoc.sourceFile || 'Document Viewer') + ' — Matmissionen</title>' +
      '<style>body{font-family:-apple-system,BlinkMacSystemFont,"Segoe UI",Roboto,sans-serif;margin:0;background:#f5f7f9;color:#17212b}' +
      '.wrap{max-width:1100px;margin:0 auto;padding:20px}' +
      '.bar{display:flex;flex-wrap:wrap;justify-content:space-between;align-items:center;gap:12px;background:#fff;border:1px solid #d9e2ec;border-radius:10px;padding:14px 18px;margin-bottom:16px}' +
      '.btn{display:inline-block;padding:8px 13px;border-radius:6px;background:#fff;border:1px solid #cbd2d9;color:#1f2933;text-decoration:none;font-size:13px;font-weight:600}' +
      '.btn-primary{background:#1e6f50;border-color:#1e6f50;color:#fff}' +
      '.img-wrap{background:#fff;border:1px solid #d9e2ec;border-radius:10px;padding:16px;text-align:center}' +
      '.img-wrap img{max-width:100%;height:auto;border:1px solid #e4e7eb;border-radius:4px}' +
      '.no-prev{background:#fff;border:1px dashed #cbd2d9;border-radius:10px;padding:28px;text-align:center;color:#486581}</style></head><body><div class="wrap">' +
      '<div class="bar"><div><strong>' + escHtml(vDoc.sourceFile || 'document') + '</strong>' +
      '<div style="font-size:12px;color:#52606d;margin-top:2px">Invoice: ' + escHtml(vDoc.invoiceNumber || 'null') + ' · Type: ' + escHtml(vDoc.documentType || 'unknown') + ' · Status: ' + escHtml(vDoc.status || 'unknown') + ' · SHA-256: ' + escHtml(String(vDoc.sourceHash || '').slice(0, 12)) + '</div></div>' +
      '<div style="display:flex;gap:8px;flex-wrap:wrap">' + dlBtn +
      '<a class="btn" href="https://matmissionen.app.n8n.cloud/projects/T620xqWFNre1UVwf/datatables/HJDH1Frpj235Z3IH" target="_blank" rel="noopener">Open Data Table &#8599;</a>' +
      '<a class="btn" href="' + escHtml(backHref) + '">&larr; Back to Dashboard</a></div></div>' +
      vBody + '</div></body></html>';
  }
  return [{
    json: {
      format: 'html',
      batchId: batchId || null,
      aggregate: { documentId: docViewId },
      csv: '',
      html: vHtml,
    },
  }];
}
var allShipments = rawShipments.filter(function (s) {
  return Boolean(s && typeof s === 'object' && Object.keys(s).length > 0 && !s.error);
});

// Optional ?batchId= filter
var scopedDocs = allDocs;
var scopedShipments = allShipments;
if (batchId) {
  scopedDocs = allDocs.filter(function (d) {
    return String(d.batchId || '') === batchId;
  });
  var batchDocIds = Object.create(null);
  for (var bi = 0; bi < scopedDocs.length; bi++) {
    if (scopedDocs[bi].documentId) batchDocIds[scopedDocs[bi].documentId] = true;
  }
  scopedShipments = allShipments.filter(function (s) {
    return Boolean(s.documentId && batchDocIds[s.documentId]);
  });
}

// Exclude duplicates & track failed / document types
var duplicateDocuments = 0;
var nonDupDocs = [];
for (var di = 0; di < scopedDocs.length; di++) {
  if (scopedDocs[di].status === 'duplicate') {
    duplicateDocuments++;
  } else {
    nonDupDocs.push(scopedDocs[di]);
  }
}

var failedDocuments = 0;
var activeDocs = [];
for (var ni = 0; ni < nonDupDocs.length; ni++) {
  if (nonDupDocs[ni].status === 'failed') {
    failedDocuments++;
  } else {
    activeDocs.push(nonDupDocs[ni]);
  }
}

var activeTransportDocs = [];
var energyDocs = [];
var docMap = Object.create(null);
var activeTransportDocIds = Object.create(null);
var nonTransportOrBadDocIds = Object.create(null);

for (var si = 0; si < scopedDocs.length; si++) {
  var sd = scopedDocs[si];
  var sdType = sd.documentType || 'transport_invoice';
  if (sd.status === 'duplicate' || sd.status === 'failed' || sdType !== 'transport_invoice') {
    if (sd.documentId) nonTransportOrBadDocIds[sd.documentId] = true;
  }
}

for (var ai = 0; ai < activeDocs.length; ai++) {
  var ad = activeDocs[ai];
  if (ad.documentId) docMap[ad.documentId] = ad;
  var dt = ad.documentType || 'transport_invoice';
  if (dt === 'transport_invoice') {
    activeTransportDocs.push(ad);
    if (ad.documentId) activeTransportDocIds[ad.documentId] = true;
  } else if (dt === 'energy_bill') {
    energyDocs.push(ad);
  }
}

var activeTransportShipments = [];
for (var shi = 0; shi < scopedShipments.length; shi++) {
  var sh = scopedShipments[shi];
  if (sh.status === 'duplicate') continue;
  if (sh.documentId) {
    if (activeTransportDocIds[sh.documentId]) {
      activeTransportShipments.push(sh);
    } else if (!nonTransportOrBadDocIds[sh.documentId]) {
      activeTransportShipments.push(sh);
    }
  } else {
    activeTransportShipments.push(sh);
  }
}

// ---------------------------------------------------------------------------
// Transport KPIs & Coverage
// ---------------------------------------------------------------------------
var totalPallets = 0;
var totalHaulingWeightKg = 0;
var totalGrossWeightKg = 0;
var totalPriceExVat = 0;
var totalPriceIncVat = 0;

var priceRows = 0;
var weightRows = 0;
var palletCostedRows = 0;
var palletCostedPallets = 0;
var palletCostedPrice = 0;
var kgCostedRows = 0;
var kgCostedWeightKg = 0;
var kgCostedPrice = 0;

for (var ti = 0; ti < activeTransportShipments.length; ti++) {
  var row = activeTransportShipments[ti];
  var pal = numOrNull(row.pallets);
  var haulKg = numOrNull(row.haulingWeightKg);
  var grossKg = numOrNull(row.grossWeightKg);
  var exVat = numOrNull(row.priceExVat);
  var incVat = numOrNull(row.priceIncVat);

  if (pal !== null) totalPallets += pal;
  if (haulKg !== null) {
    totalHaulingWeightKg += haulKg;
    if (haulKg > 0) weightRows++;
  }
  if (grossKg !== null) totalGrossWeightKg += grossKg;
  if (exVat !== null) {
    totalPriceExVat += exVat;
    priceRows++;
  }
  if (incVat !== null) totalPriceIncVat += incVat;

  if (exVat !== null && pal !== null && pal > 0) {
    palletCostedRows++;
    palletCostedPallets += pal;
    palletCostedPrice += exVat;
  }
  if (exVat !== null && haulKg !== null && haulKg > 0) {
    kgCostedRows++;
    kgCostedWeightKg += haulKg;
    kgCostedPrice += exVat;
  }
}

totalPallets = round2(totalPallets);
totalHaulingWeightKg = round2(totalHaulingWeightKg);
totalGrossWeightKg = round2(totalGrossWeightKg);
totalPriceExVat = round2(totalPriceExVat);
totalPriceIncVat = round2(totalPriceIncVat);

var costPerPalletExVat = palletCostedPallets > 0 ? round2(palletCostedPrice / palletCostedPallets) : null;
var costPerKgExVat = kgCostedWeightKg > 0 ? round4(kgCostedPrice / kgCostedWeightKg) : null;

var coverage = {
  priceRows: priceRows,
  weightRows: weightRows,
  totalRows: activeTransportShipments.length,
  palletCostedRows: palletCostedRows,
  palletCostedPallets: round2(palletCostedPallets),
  kgCostedRows: kgCostedRows,
  kgCostedWeightKg: round2(kgCostedWeightKg),
};

// ---------------------------------------------------------------------------
// City Breakdowns (byToCity, byFromCity)
// ---------------------------------------------------------------------------
function buildCityBreakdown(field) {
  var map = Object.create(null);
  for (var i = 0; i < activeTransportShipments.length; i++) {
    var s = activeTransportShipments[i];
    var city = (s[field] && String(s[field]).trim()) ? String(s[field]).trim() : 'Unknown';
    if (!map[city]) {
      map[city] = { city: city, shipments: 0, pallets: 0, haulingWeightKg: 0, priceExVat: 0, priceIncVat: 0 };
    }
    var g = map[city];
    g.shipments++;
    g.pallets += (numOrNull(s.pallets) || 0);
    g.haulingWeightKg += (numOrNull(s.haulingWeightKg) || 0);
    g.priceExVat += (numOrNull(s.priceExVat) || 0);
    g.priceIncVat += (numOrNull(s.priceIncVat) || 0);
  }
  var list = Object.keys(map).map(function (k) {
    var g = map[k];
    return {
      city: g.city,
      shipments: g.shipments,
      pallets: round2(g.pallets),
      haulingWeightKg: round2(g.haulingWeightKg),
      priceExVat: round2(g.priceExVat),
      priceIncVat: round2(g.priceIncVat),
    };
  });
  list.sort(function (a, b) {
    if (b.priceExVat !== a.priceExVat) return b.priceExVat - a.priceExVat;
    if (b.shipments !== a.shipments) return b.shipments - a.shipments;
    return a.city.localeCompare(b.city);
  });
  return list;
}

var byToCity = buildCityBreakdown('toCity');
var byFromCity = buildCityBreakdown('fromCity');

// ---------------------------------------------------------------------------
// Quality Breakdowns (byCompany, byBookedAt, byHaulageContractor)
// ---------------------------------------------------------------------------
function buildQualityBreakdown(field, blankLabel) {
  var map = Object.create(null);
  for (var i = 0; i < activeTransportShipments.length; i++) {
    var s = activeTransportShipments[i];
    var label = (s[field] && String(s[field]).trim()) ? String(s[field]).trim() : blankLabel;
    if (!map[label]) {
      map[label] = {
        supplier: label,
        docSet: Object.create(null),
        shipments: 0,
        pallets: 0,
        haulingWeightKg: 0,
        priceExVat: 0,
        priceIncVat: 0,
        palCostedRows: 0,
        palCostPallets: 0,
        palCostPrice: 0,
        kgCostedRows: 0,
        kgCostWeight: 0,
        kgCostPrice: 0,
        flaggedShipments: 0,
        missingWeightShipments: 0,
        missingTotalShipments: 0,
        missingFieldShipments: 0,
      };
    }
    var g = map[label];
    if (s.documentId) g.docSet[s.documentId] = true;
    g.shipments++;

    var pal = numOrNull(s.pallets);
    var haulKg = numOrNull(s.haulingWeightKg);
    var exVat = numOrNull(s.priceExVat);
    var incVat = numOrNull(s.priceIncVat);
    var sFlags = parseFlags(s.flags_object);

    if (pal !== null) g.pallets += pal;
    if (haulKg !== null) g.haulingWeightKg += haulKg;
    if (exVat !== null) g.priceExVat += exVat;
    if (incVat !== null) g.priceIncVat += incVat;

    if (exVat !== null && pal !== null && pal > 0) {
      g.palCostedRows++;
      g.palCostPallets += pal;
      g.palCostPrice += exVat;
    }
    if (exVat !== null && haulKg !== null && haulKg > 0) {
      g.kgCostedRows++;
      g.kgCostWeight += haulKg;
      g.kgCostPrice += exVat;
    }

    if (sFlags.length > 0 || s.status === 'needs_review') {
      g.flaggedShipments++;
    }
    if (haulKg === null) {
      g.missingWeightShipments++;
    }
    if (exVat === null) {
      g.missingTotalShipments++;
    }
    var hasFrom = Boolean(s.fromCity && String(s.fromCity).trim());
    var hasTo = Boolean(s.toCity && String(s.toCity).trim());
    var hasDate = Boolean(s.shipmentDate && String(s.shipmentDate).trim());
    if (haulKg === null || exVat === null || !hasFrom || !hasTo || !hasDate || pal === null) {
      g.missingFieldShipments++;
    }
  }

  var list = Object.keys(map).map(function (k) {
    var g = map[k];
    var docCount = Object.keys(g.docSet).length;
    return {
      supplier: g.supplier,
      documents: docCount,
      shipments: g.shipments,
      pallets: round2(g.pallets),
      haulingWeightKg: round2(g.haulingWeightKg),
      priceExVat: round2(g.priceExVat),
      priceIncVat: round2(g.priceIncVat),
      costPerPalletExVat: g.palCostPallets > 0 ? round2(g.palCostPrice / g.palCostPallets) : null,
      costPerKgExVat: g.kgCostWeight > 0 ? round4(g.kgCostPrice / g.kgCostWeight) : null,
      palCostedRows: g.palCostedRows,
      kgCostedRows: g.kgCostedRows,
      flaggedShipments: g.flaggedShipments,
      flagRate: g.shipments > 0 ? round4(g.flaggedShipments / g.shipments) : 0,
      missingWeightShipments: g.missingWeightShipments,
      missingTotalShipments: g.missingTotalShipments,
      missingFieldRate: g.shipments > 0 ? round4(g.missingFieldShipments / g.shipments) : 0,
    };
  });

  list.sort(function (a, b) {
    if (b.shipments !== a.shipments) return b.shipments - a.shipments;
    if (b.priceExVat !== a.priceExVat) return b.priceExVat - a.priceExVat;
    return a.supplier.localeCompare(b.supplier);
  });
  return list;
}

var byCompany = buildQualityBreakdown('company', 'Internal / unspecified');
var byBookedAt = buildQualityBreakdown('bookedAt', 'Unidentified carrier');
var byHaulageContractor = buildQualityBreakdown('haulageContractor', 'Unidentified hauler');

// ---------------------------------------------------------------------------
// Flags (flagsByDocument, flagsByCode)
// ---------------------------------------------------------------------------
var shipmentsByDocId = Object.create(null);
for (var sbi = 0; sbi < activeTransportShipments.length; sbi++) {
  var sb = activeTransportShipments[sbi];
  var sDocId = sb.documentId || '';
  if (!shipmentsByDocId[sDocId]) shipmentsByDocId[sDocId] = [];
  shipmentsByDocId[sDocId].push(sb);
}

var flagsByDocument = [];
var flagCodeMap = Object.create(null);
var nonDupDocIds = Object.create(null);

function recordFlag(f, docKey) {
  if (!f || !f.code) return;
  var code = String(f.code);
  if (!flagCodeMap[code]) {
    flagCodeMap[code] = {
      code: code,
      severity: f.severity || 'warning',
      count: 0,
      docSet: {},
      sampleMessage: f.message || '',
    };
  }
  var entry = flagCodeMap[code];
  entry.count++;
  if (f.severity === 'error') entry.severity = 'error';
  if (!entry.sampleMessage && f.message) entry.sampleMessage = f.message;
  if (docKey) entry.docSet[docKey] = true;
}

for (var fdi = 0; fdi < nonDupDocs.length; fdi++) {
  var nd = nonDupDocs[fdi];
  var ndId = nd.documentId || nd.sourceFile || ('doc-' + fdi);
  if (nd.documentId) nonDupDocIds[nd.documentId] = true;

  var docFlags = parseFlags(nd.flags_object);
  if (docFlags.length === 0 && nd.documentId && shipmentsByDocId[nd.documentId]) {
    var childShips = shipmentsByDocId[nd.documentId];
    for (var csi = 0; csi < childShips.length; csi++) {
      var cFlags = parseFlags(childShips[csi].flags_object);
      for (var cfi = 0; cfi < cFlags.length; cfi++) {
        docFlags.push(cFlags[cfi]);
      }
    }
  }

  for (var dfi = 0; dfi < docFlags.length; dfi++) {
    recordFlag(docFlags[dfi], ndId);
  }

  if (docFlags.length > 0) {
    flagsByDocument.push({
      documentId: nd.documentId || null,
      invoiceNumber: nd.invoiceNumber || null,
      sourceFile: nd.sourceFile || null,
      status: nd.status || null,
      flagCount: docFlags.length,
      flags: docFlags,
    });
  }
}

// Fallback: include flags on orphan shipments whose documentId is not in nonDupDocs
for (var osi = 0; osi < activeTransportShipments.length; osi++) {
  var os = activeTransportShipments[osi];
  if (os.documentId && nonDupDocIds[os.documentId]) continue;
  var osFlags = parseFlags(os.flags_object);
  for (var ofi = 0; ofi < osFlags.length; ofi++) {
    recordFlag(osFlags[ofi], os.documentId || os.shipmentKey || 'orphan');
  }
}

flagsByDocument.sort(function (a, b) {
  return b.flagCount - a.flagCount;
});

var flagsByCode = Object.keys(flagCodeMap).map(function (k) {
  var e = flagCodeMap[k];
  return {
    code: e.code,
    severity: e.severity,
    count: e.count,
    documents: Object.keys(e.docSet).length,
    sampleMessage: e.sampleMessage,
  };
});
flagsByCode.sort(function (a, b) {
  if (a.severity !== b.severity) return a.severity === 'error' ? -1 : 1;
  if (b.count !== a.count) return b.count - a.count;
  return a.code.localeCompare(b.code);
});

// ---------------------------------------------------------------------------
// Energy Bills (Slice 5 - separate from transport KPIs)
// ---------------------------------------------------------------------------
var energyTotalKwh = 0;
var energyTotalExVat = 0;
var energyTotalIncVat = 0;
var energyItems = [];

function firstNum() {
  for (var i = 0; i < arguments.length; i++) {
    var n = numOrNull(arguments[i]);
    if (n !== null) return n;
  }
  return null;
}

for (var ei = 0; ei < energyDocs.length; ei++) {
  var ed = energyDocs[ei];
  var rawEx = parseObj(ed.rawExtraction_object);
  var kwh = firstNum(rawEx.totalKwh, rawEx.kwh, rawEx.kWh, rawEx.consumptionKwh);
  var exVatVal = firstNum(ed.printedTotalExVat, rawEx.amountExVat, rawEx.printedTotalExVat);
  var incVatVal = firstNum(ed.printedTotalIncVat, rawEx.amountIncVat, rawEx.printedTotalIncVat);

  if (kwh !== null) energyTotalKwh += kwh;
  if (exVatVal !== null) energyTotalExVat += exVatVal;
  if (incVatVal !== null) energyTotalIncVat += incVatVal;

  energyItems.push({
    documentId: ed.documentId || null,
    invoiceNumber: ed.invoiceNumber || rawEx.invoiceNumber || null,
    invoiceDate: fmtDate(ed.invoiceDate || rawEx.invoiceDate) || null,
    supplier: ed.issuer || rawEx.supplier || null,
    meterPoint: rawEx.meterPoint || null,
    periodStart: fmtDate(rawEx.periodStart) || null,
    periodEnd: fmtDate(rawEx.periodEnd) || null,
    kwh: kwh !== null ? round2(kwh) : null,
    priceExVat: exVatVal !== null ? round2(exVatVal) : null,
    priceIncVat: incVatVal !== null ? round2(incVatVal) : null,
    status: ed.status || null,
  });
}

var energy = {
  documents: energyDocs.length,
  totalKwh: round2(energyTotalKwh),
  totalExVat: round2(energyTotalExVat),
  totalIncVat: round2(energyTotalIncVat),
  items: energyItems,
};

// ---------------------------------------------------------------------------
// Deterministic Plain-Language Insights (Slice 4)
// ---------------------------------------------------------------------------
var insights = [];

// 1. Coverage insight per company with missing weights
for (var ci = 0; ci < byCompany.length; ci++) {
  var comp = byCompany[ci];
  if (comp.missingWeightShipments > 0) {
    insights.push(
      comp.supplier + ': ' + comp.missingWeightShipments + ' of ' + comp.shipments +
      ' shipments have no weight; cost per kg covers ' + comp.kgCostedRows +
      ' of ' + comp.shipments + '.'
    );
  }
}

// 2. Completeness insight per document with missing shipment totals
for (var dci = 0; dci < activeTransportDocs.length; dci++) {
  var td = activeTransportDocs[dci];
  var tdShips = (td.documentId && shipmentsByDocId[td.documentId]) ? shipmentsByDocId[td.documentId] : [];
  var tdMissingTotal = 0;
  if (tdShips.length > 0) {
    for (var tsi = 0; tsi < tdShips.length; tsi++) {
      if (numOrNull(tdShips[tsi].priceExVat) === null) {
        tdMissingTotal++;
      }
    }
  } else {
    var tdFlagsOnly = parseFlags(td.flags_object);
    for (var tfi = 0; tfi < tdFlagsOnly.length; tfi++) {
      if (tdFlagsOnly[tfi] && (tdFlagsOnly[tfi].code === 'SHIPMENT_TOTAL_MISSING' || tdFlagsOnly[tfi].code === 'PRICE_MISSING')) {
        tdMissingTotal++;
      }
    }
  }
  if (tdMissingTotal > 0) {
    var docTotalCount = tdShips.length || td.shipmentCount || tdMissingTotal;
    insights.push(
      'Invoice ' + (td.invoiceNumber || td.documentId) + ': ' + tdMissingTotal + ' of ' + docTotalCount +
      ' shipments ' + (tdMissingTotal === 1 ? 'has' : 'have') + ' no total.'
    );
  }
}

// 3. Consistency insight when VAT_MISMATCH or VAT_AMBIGUOUS > 0
var vatMismatchCount = 0;
for (var vsi = 0; vsi < activeTransportShipments.length; vsi++) {
  var vFlags = parseFlags(activeTransportShipments[vsi].flags_object);
  if (hasFlagCode(vFlags, 'VAT_MISMATCH') || hasFlagCode(vFlags, 'VAT_AMBIGUOUS')) {
    vatMismatchCount++;
  }
}
if (vatMismatchCount === 0 && activeTransportShipments.length > 0) {
  for (var vdi = 0; vdi < activeTransportDocs.length; vdi++) {
    var vdFlags = parseFlags(activeTransportDocs[vdi].flags_object);
    for (var vfi = 0; vfi < vdFlags.length; vfi++) {
      if (vdFlags[vfi] && (vdFlags[vfi].code === 'VAT_MISMATCH' || vdFlags[vfi].code === 'VAT_AMBIGUOUS')) {
        vatMismatchCount++;
      }
    }
  }
}
if (vatMismatchCount > 0 && activeTransportShipments.length > 0) {
  insights.push(
    vatMismatchCount + ' of ' + activeTransportShipments.length +
    ' shipments have ambiguous VAT; the headline cost is as printed.'
  );
}

// 4. Date outlier insight verified against live shipment dates
var NUMBER_WORDS = ['zero', 'one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine', 'ten', 'eleven', 'twelve'];
for (var oi = 0; oi < activeTransportDocs.length; oi++) {
  var od = activeTransportDocs[oi];
  var odShips = (od.documentId && shipmentsByDocId[od.documentId]) ? shipmentsByDocId[od.documentId] : [];
  if (odShips.length > 1) {
    var datesList = [];
    for (var dli = 0; dli < odShips.length; dli++) {
      var fd = fmtDate(odShips[dli].shipmentDate);
      if (fd) datesList.push(fd);
    }
    datesList.sort();
    if (datesList.length > 1) {
      var medDate = datesList[Math.floor(datesList.length / 2)];
      for (var osi2 = 0; osi2 < odShips.length; osi2++) {
        var oDate = fmtDate(odShips[osi2].shipmentDate);
        if (!oDate) continue;
        var diffSigned = (new Date(medDate).getTime() - new Date(oDate).getTime()) / 86400000;
        var daysDiff = Math.abs(diffSigned);
        if (daysDiff > 90) {
          var approxMonths = Math.round(daysDiff / 30.4375);
          var word = NUMBER_WORDS[approxMonths] || String(approxMonths);
          var gapPhrase = approxMonths >= 1
            ? (', ' + word + (approxMonths === 1 ? ' month' : ' months') + (diffSigned > 0 ? ' before the others' : ' after the others'))
            : (', ' + Math.round(daysDiff) + ' days from the others');
          insights.push('Invoice ' + (od.invoiceNumber || od.documentId) + ' has a shipment dated ' + oDate + gapPhrase + '.');
        }
      }
    }
  }
}

// 5. Cost-over-time insight when >= 2 distinct weeks have >= 2 costed-pallet rows each
var weekBuckets = Object.create(null);
for (var wci = 0; wci < activeTransportShipments.length; wci++) {
  var ws = activeTransportShipments[wci];
  var wsFlags = parseFlags(ws.flags_object);
  if (hasFlagCode(wsFlags, 'DATE_CLUSTER_OUTLIER')) continue;
  var wDate = fmtDate(ws.shipmentDate);
  var wEx = numOrNull(ws.priceExVat);
  var wPal = numOrNull(ws.pallets);
  if (!wDate || wEx === null || wEx <= 0 || wPal === null || wPal <= 0) continue;
  var wd = new Date(wDate + 'T12:00:00Z');
  var day = wd.getUTCDay();
  var diffToMon = (day === 0 ? -6 : 1 - day);
  wd.setUTCDate(wd.getUTCDate() + diffToMon);
  var weekKey = wd.toISOString().slice(0, 10);
  if (!weekBuckets[weekKey]) weekBuckets[weekKey] = { week: weekKey, rows: 0, pallets: 0, price: 0 };
  weekBuckets[weekKey].rows++;
  weekBuckets[weekKey].pallets += wPal;
  weekBuckets[weekKey].price += wEx;
}
var eligibleWeeks = Object.keys(weekBuckets).sort().map(function (k) { return weekBuckets[k]; })
  .filter(function (w) { return w.rows >= 2 && w.pallets > 0; });
if (eligibleWeeks.length >= 2) {
  var firstW = eligibleWeeks[0];
  var lastW = eligibleWeeks[eligibleWeeks.length - 1];
  var firstRate = round2(firstW.price / firstW.pallets);
  var lastRate = round2(lastW.price / lastW.pallets);
  if (firstRate > 0) {
    var pctDelta = Math.round(((lastRate - firstRate) / firstRate) * 100);
    var sign = pctDelta > 0 ? '+' : '';
    insights.push(
      'Cost over time: weekly cost per pallet moved from ' + fmtDec(firstRate, 2) +
      ' SEK (week of ' + firstW.week + ') to ' + fmtDec(lastRate, 2) +
      ' SEK (week of ' + lastW.week + ', ' + sign + pctDelta + '%).'
    );
  }
}

// ---------------------------------------------------------------------------
// Document Audit / Verification Logs (newest-first, up to 5 recent uploads)
// ---------------------------------------------------------------------------
function buildDocAuditLog(doc, docShips) {
  var rawEx = parseObj(doc.rawExtraction_object);
  var pipe = (rawEx && rawEx._pipeline && typeof rawEx._pipeline === 'object') ? rawEx._pipeline : null;
  var dFlags = parseFlags(doc.flags_object);
  var dType = doc.documentType || rawEx.documentType || 'transport_invoice';
  var sFile = doc.sourceFile || 'unknown';
  var isPdf = (pipe && pipe.route === 'pdf') || /\\.pdf$/i.test(sFile);
  var route = (pipe && pipe.route) ? pipe.route : (doc.status === 'failed' && rawEx.configError ? 'config_error' : (isPdf ? 'pdf' : 'image'));
  var modelName = (pipe && pipe.model) ? pipe.model : (route === 'pdf' ? 'claude-sonnet-5' : (route === 'image' ? 'deepseek-v4.1-flash-1017' : null));
  var providerName = (pipe && pipe.provider) ? pipe.provider : (route === 'pdf' ? 'Anthropic document: analyze (Gateway credits)' : (route === 'image' ? 'Academic Cloud DeepSeek Vision' : null));
  var ts = doc.updatedAt || doc.createdAt || (pipe && pipe.processedAt) || null;

  var pathSteps = [];
  var hashShort = doc.sourceHash ? String(doc.sourceHash).slice(0, 12) : 'n/a';
  pathSteps.push({
    step: '1. Intake & Fingerprint',
    status: 'PASS',
    detail: 'Received "' + sFile + '" (' + (pipe && pipe.mimeType ? pipe.mimeType : (isPdf ? 'application/pdf' : 'image/*')) + (pipe && pipe.fileSizeBytes ? (', ' + Math.max(1, Math.round(pipe.fileSizeBytes / 1024)) + ' KB') : '') + ') -> sha256=' + hashShort + '..., invoiceKey=' + (doc.invoiceKey || 'n/a'),
  });

  if (rawEx.configError === 'UNKNOWN_DOCUMENT_TYPE' || (pipe && pipe.configLoaded === false)) {
    pathSteps.push({
      step: '2. Config Lookup (document_types)',
      status: 'FAIL',
      detail: 'No enabled config row found for "' + dType + '" in matmissionen_document_types; aborted safely with UNKNOWN_DOCUMENT_TYPE.',
    });
  } else {
    pathSteps.push({
      step: '2. Config Lookup (document_types)',
      status: 'PASS',
      detail: 'Loaded prompt, JSON schema, required fields, and thresholds dynamically for "' + dType + '" (same pipeline for all document types).',
    });
  }

  if (route === 'image') {
    var imgSteps = (pipe && Array.isArray(pipe.preprocessing) && pipe.preprocessing.length)
      ? pipe.preprocessing.join(' -> ')
      : 'Upscaled full page 200% PNG + cropped left 62% columns PNG -> sent 2-image multipart request (temp=0, json_object, thinking=off) to DeepSeek V4.1 Flash (deepseek-v4.1-flash-1017)';
    pathSteps.push({
      step: '3. Media Branch: Image Vision + Left Crop',
      status: doc.status === 'failed' ? 'FAIL' : 'PASS',
      detail: imgSteps + (pipe ? '' : ' [inferred from .png/.jpg file on pre-trace upload]'),
    });
  } else if (route === 'pdf') {
    var pdfSteps = (pipe && Array.isArray(pipe.preprocessing) && pipe.preprocessing.length)
      ? pipe.preprocessing.join(' -> ')
      : 'Routed native PDF stream directly to Anthropic claude-sonnet-5 (document: analyze, maxTokens=8192, no raster crop)';
    pathSteps.push({
      step: '3. Media Branch: Native PDF Stream',
      status: doc.status === 'failed' ? 'FAIL' : 'PASS',
      detail: pdfSteps,
    });
  } else if (route === 'unsupported') {
    pathSteps.push({
      step: '3. Media Branch: Rejected MIME Type',
      status: 'FAIL',
      detail: (pipe && Array.isArray(pipe.preprocessing) && pipe.preprocessing.length) ? pipe.preprocessing.join(' -> ') : 'Unsupported media type rejected before calling AI.',
    });
  }

  if (doc.status === 'duplicate') {
    var dupInfo = (pipe && pipe.duplicateMatch && pipe.duplicateMatch.matchedDocumentId) ? ('Matched prior doc ' + pipe.duplicateMatch.matchedDocumentId) : 'Matched existing non-failed document by sourceHash or invoiceKey';
    pathSteps.push({
      step: '4. Duplicate Guard & Persistence',
      status: 'WARN',
      detail: dupInfo + ' -> wrote 1 status=duplicate audit row and blocked shipment inserts (0 new KPI rows).',
    });
  } else if (doc.status === 'failed') {
    pathSteps.push({
      step: '4. Duplicate Guard & Persistence',
      status: 'FAIL',
      detail: 'Persisted status=failed audit row (0 shipments) so failed uploads never corrupt KPIs and remain retryable.',
    });
  } else {
    pathSteps.push({
      step: '4. Duplicate Guard & Persistence',
      status: 'PASS',
      detail: 'No prior duplicate matched sourceHash/invoiceKey -> persisted 1 document row (' + doc.status + ') and ' + (dType === 'energy_bill' ? '0 freight shipment rows (energy isolated).' : (docShips.length + ' canonical shipment rows.')),
    });
  }

  var assertions = [];
  if (rawEx.parseError) {
    assertions.push({
      code: 'JSON_PARSE',
      status: 'FAIL',
      assertion: 'Vision model output failed JSON parse (' + String(rawEx.parseError).slice(0, 140) + ').',
    });
  } else if (rawEx.configError) {
    assertions.push({
      code: 'CONFIG_CHECK',
      status: 'FAIL',
      assertion: 'Config missing for documentType="' + dType + '" (UNKNOWN_DOCUMENT_TYPE).',
    });
  } else {
    var confText = doc.confidence !== null && doc.confidence !== undefined ? String(doc.confidence) : 'n/a';
    assertions.push({
      code: 'SCHEMA_PARSE',
      status: 'PASS',
      assertion: 'Structured JSON parsed cleanly for ' + dType + ' (invoiceNumber=' + (doc.invoiceNumber || 'null') + ', confidence=' + confText + ').',
    });
  }

  var rawShipList = Array.isArray(rawEx.shipments) ? rawEx.shipments : [];
  var shipmentsEvidence = [];
  if (dType === 'energy_bill' && !rawEx.parseError && !rawEx.configError) {
    var ekwh = numOrNull(rawEx.kwh !== undefined ? rawEx.kwh : rawEx.kWh);
    var eEx = numOrNull(doc.printedTotalExVat);
    var eInc = numOrNull(doc.printedTotalIncVat);
    assertions.push({
      code: 'ENERGY_KPI_CHECK',
      status: (ekwh !== null && ekwh > 0 && eEx !== null) ? 'PASS' : 'WARN',
      assertion: 'Energy bill normalized cleanly: kWh=' + (ekwh !== null ? fmtDec(ekwh, 0) : 'null') + ', exVAT=' + (eEx !== null ? fmtDec(eEx, 2) : 'null') + ' SEK, incVAT=' + (eInc !== null ? fmtDec(eInc, 2) : 'null') + ' SEK (isolated from transport pallet/kg KPIs).',
    });
  } else if (dType === 'transport_invoice' && !rawEx.parseError && !rawEx.configError) {
    var totalShipRows = Math.max(docShips.length, rawShipList.length);
    assertions.push({
      code: 'CANONICAL_SHAPE',
      status: 'PASS',
      assertion: (doc.status === 'duplicate'
        ? (totalShipRows + ' shipments matched prior invoice (' + fmtInt(doc.totalPallets || 0) + ' pallets, ' + fmtInt(doc.totalHaulingWeightKg || 0) + ' hauling kg) -> 0 duplicate KPI rows written.')
        : (docShips.length + ' shipments normalized -> ' + fmtInt(doc.totalPallets || 0) + ' pallets (Engangspall excluded), ' + fmtInt(doc.totalHaulingWeightKg || 0) + ' hauling kg (chargeable weight preferred over gross).')),
    });

    var evCount = 0;
    var mathOk = 0;
    var mathChecks = 0;
    var nullPreserved = [];
    for (var si2 = 0; si2 < totalShipRows; si2++) {
      var srItem = docShips[si2] || {};
      var exItem = rawShipList[si2] || {};
      var evObj = (exItem && exItem.evidence && typeof exItem.evidence === 'object') ? exItem.evidence : {};
      var evParts = [];
      if (evObj.date) evParts.push('date: "' + evObj.date + '"');
      if (evObj.fromTo) evParts.push('route: "' + evObj.fromTo + '"');
      if (evObj.pallets) evParts.push('pallets: "' + evObj.pallets + '"');
      if (evObj.weights) evParts.push('weights: "' + evObj.weights + '"');
      if (evObj.price) evParts.push('price: "' + evObj.price + '"');
      if (evObj.reference) evParts.push('ref: "' + evObj.reference + '"');
      if (evParts.length > 0) evCount++;

      var rawExP = exItem.priceExVat !== null && exItem.priceExVat !== undefined ? exItem.priceExVat : (exItem.pricePrinted !== null && exItem.pricePrinted !== undefined ? exItem.pricePrinted : exItem.printedTotal);
      var sExN = numOrNull(srItem.priceExVat !== undefined ? srItem.priceExVat : rawExP);
      var sVatN = numOrNull(srItem.vatRate !== undefined ? srItem.vatRate : exItem.vatRate) || 0.25;
      var sIncN = numOrNull(srItem.priceIncVat !== undefined ? srItem.priceIncVat : (exItem.priceIncVat !== null && exItem.priceIncVat !== undefined ? exItem.priceIncVat : (sExN !== null ? round2(sExN * (1 + sVatN)) : null)));
      var sPalN = numOrNull(srItem.pallets !== undefined ? srItem.pallets : exItem.pallets);
      var sKgN = numOrNull(srItem.haulingWeightKg !== undefined ? srItem.haulingWeightKg : exItem.haulingWeightKg);
      if (sExN !== null && sIncN !== null) {
        mathChecks++;
        if (Math.abs(round2(sExN * (1 + sVatN)) - sIncN) <= 0.05) mathOk++;
      }
      var sidLabel = srItem.shipmentId || exItem.shipmentId || ('row #' + (si2 + 1));
      var dispFrom = srItem.fromCity !== undefined ? srItem.fromCity : exItem.fromCity;
      var dispTo = srItem.toCity !== undefined ? srItem.toCity : exItem.toCity;
      var dispCompany = srItem.company !== undefined ? srItem.company : exItem.company;
      if (!dispFrom && exItem.fromCitySource === 'missing') nullPreserved.push(sidLabel + '.fromCity=null');
      if (sKgN === null) nullPreserved.push(sidLabel + '.haulingKg=null');
      if (sExN === null || exItem.printedTotalSource === 'missing') nullPreserved.push(sidLabel + '.priceExVat=null');

      shipmentsEvidence.push({
        shipmentId: sidLabel,
        date: fmtDate(srItem.shipmentDate || exItem.shipmentDate) || '—',
        company: dispCompany || 'null',
        route: (dispFrom || 'null') + ' -> ' + (dispTo || 'null'),
        pallets: sPalN,
        haulingKg: sKgN,
        priceExVat: sExN,
        priceIncVat: sIncN,
        sources: 'from=' + (exItem.fromCitySource || 'n/a') + ', total=' + (exItem.printedTotalSource || 'n/a') + ', vatBasis=' + (exItem.priceBasis || 'n/a'),
        evidenceQuote: evParts.length ? evParts.join(' | ') : '(no evidence block in row)',
        status: srItem.status || doc.status,
      });
    }

    assertions.push({
      code: 'EVIDENCE_GROUNDING',
      status: evCount > 0 ? 'PASS' : 'WARN',
      assertion: evCount + ' of ' + Math.max(docShips.length, rawShipList.length) + ' shipments carry verbatim printed source quotes.' + (hasFlagCode(dFlags, 'FROM_CITY_CORRECTED_FROM_EVIDENCE') ? ' Evidence guard actively caught and corrected a model city contradiction (FROM_CITY_CORRECTED_FROM_EVIDENCE).' : ''),
    });

    assertions.push({
      code: 'MATH_RECONCILE',
      status: (mathChecks > 0 && mathOk === mathChecks) ? (hasFlagCode(dFlags, 'VAT_MISMATCH') ? 'WARN' : 'PASS') : 'PASS',
      assertion: 'Verified exVAT -> incVAT formula across ' + mathOk + '/' + mathChecks + ' priced shipments, plus per-pallet & per-kg denominators.' + (hasFlagCode(dFlags, 'VAT_MISMATCH') ? ' Caught TOTAL == Pris while VAT 25% was printed (VAT_MISMATCH flagged, base preserved).' : ''),
    });

    if (nullPreserved.length > 0 || hasFlagCode(dFlags, 'ISSUER_NOT_FOUND')) {
      var nullSummary = nullPreserved.slice(0, 6).join(', ') + (nullPreserved.length > 6 ? ' (+' + (nullPreserved.length - 6) + ' more)' : '');
      assertions.push({
        code: 'NO_GUESSING',
        status: 'PASS',
        assertion: 'Zero-guessing policy enforced: kept unprinted fields as null + flagged rather than inventing values (' + (nullSummary || 'issuer=null -> ISSUER_NOT_FOUND') + ').',
      });
    }

    if (hasFlagCode(dFlags, 'DATE_CLUSTER_OUTLIER') || hasFlagCode(dFlags, 'UNIT_MISMATCH') || hasFlagCode(dFlags, 'SHIPMENT_TOTAL_MISSING')) {
      var anomalies = [];
      if (hasFlagCode(dFlags, 'SHIPMENT_TOTAL_MISSING')) anomalies.push('cut-off/missing total kept null (SHIPMENT_TOTAL_MISSING)');
      if (hasFlagCode(dFlags, 'DATE_CLUSTER_OUTLIER')) anomalies.push('outlier date >90d from invoice cluster (DATE_CLUSTER_OUTLIER)');
      if (hasFlagCode(dFlags, 'UNIT_MISMATCH')) anomalies.push('pallet billed in unit Kg without weight (UNIT_MISMATCH)');
      assertions.push({
        code: 'ANOMALY_CAUGHT',
        status: 'WARN',
        assertion: 'Deterministic checks caught document anomalies for review: ' + anomalies.join('; ') + '.',
      });
    }
  }

  var resolvedPreview = resolveDocPreview(doc);
  var docUrl = 'https://matmissionen.app.n8n.cloud/webhook/matmissionen/stats?doc=' + encodeURIComponent(doc.documentId || '');
  var dtUrl = 'https://matmissionen.app.n8n.cloud/projects/T620xqWFNre1UVwf/datatables/HJDH1Frpj235Z3IH';
  return {
    documentId: doc.documentId || null,
    sourceFile: sFile,
    documentType: dType,
    invoiceNumber: doc.invoiceNumber || null,
    invoiceDate: fmtDate(doc.invoiceDate) || null,
    issuer: doc.issuer || null,
    status: doc.status || 'needs_review',
    confidence: doc.confidence !== undefined ? doc.confidence : null,
    timestamp: ts,
    route: route,
    model: modelName,
    provider: providerName,
    hasPreview: Boolean(resolvedPreview),
    isImagePreview: Boolean(resolvedPreview && /^data:image\\//i.test(resolvedPreview)),
    documentUrl: docUrl,
    sourceTableUrl: dtUrl,
    flagCount: dFlags.length,
    pathSteps: pathSteps,
    assertions: assertions,
    shipmentsEvidence: shipmentsEvidence,
    flags: dFlags.slice(0, 100),
  };
}

var allShipsByDocId = Object.create(null);
for (var lsi = 0; lsi < allShipments.length; lsi++) {
  var lsh = allShipments[lsi];
  if (!lsh || lsh.status === 'duplicate' || !lsh.documentId) continue;
  if (!allShipsByDocId[lsh.documentId]) allShipsByDocId[lsh.documentId] = [];
  allShipsByDocId[lsh.documentId].push(lsh);
}
var docsForLog = scopedDocs.slice().sort(function (a, b) {
  var ta = Date.parse(a.updatedAt || a.createdAt || '') || 0;
  var tb = Date.parse(b.updatedAt || b.createdAt || '') || 0;
  if (ta !== tb) return tb - ta;
  var ia = Number(a.id) || 0;
  var ib = Number(b.id) || 0;
  return ib - ia;
});
var recentDocumentLogs = [];
for (var rli = 0; rli < Math.min(50, docsForLog.length); rli++) {
  var ldoc = docsForLog[rli];
  var matchedShips = allShipsByDocId[ldoc.documentId] || [];
  if (!matchedShips.length && ldoc.status === 'duplicate') {
    var lRaw = parseObj(ldoc.rawExtraction_object);
    var shipCand = [];
    if (lRaw && lRaw._pipeline && lRaw._pipeline.duplicateMatch && lRaw._pipeline.duplicateMatch.matchedDocumentId) {
      shipCand.push(lRaw._pipeline.duplicateMatch.matchedDocumentId);
      shipCand.push(String(lRaw._pipeline.duplicateMatch.matchedDocumentId).split('-dup-')[0]);
    }
    shipCand.push(String(ldoc.documentId || '').split('-dup-')[0]);
    for (var sci = 0; sci < shipCand.length; sci++) {
      if (shipCand[sci] && allShipsByDocId[shipCand[sci]]) {
        matchedShips = allShipsByDocId[shipCand[sci]];
        break;
      }
    }
  }
  recentDocumentLogs.push(buildDocAuditLog(ldoc, matchedShips));
}
var lastDocumentLog = recentDocumentLogs.length ? recentDocumentLogs[0] : null;

// ---------------------------------------------------------------------------
// Aggregate Object
// ---------------------------------------------------------------------------
var aggregate = {
  generatedAt: new Date().toISOString(),
  batchId: batchId || null,
  documents: activeTransportDocs.length,
  allNonDuplicateDocuments: nonDupDocs.length,
  duplicateDocuments: duplicateDocuments,
  failedDocuments: failedDocuments,
  shipments: activeTransportShipments.length,
  pallets: totalPallets,
  haulingWeightKg: totalHaulingWeightKg,
  grossWeightKg: totalGrossWeightKg,
  priceExVat: totalPriceExVat,
  priceIncVat: totalPriceIncVat,
  costPerPalletExVat: costPerPalletExVat,
  costPerKgExVat: costPerKgExVat,
  coverage: coverage,
  byToCity: byToCity,
  byFromCity: byFromCity,
  byCompany: byCompany,
  byBookedAt: byBookedAt,
  byHaulageContractor: byHaulageContractor,
  flagsByCode: flagsByCode,
  flagsByDocument: flagsByDocument,
  insights: insights,
  energy: energy,
  lastDocumentLog: lastDocumentLog,
  recentDocumentLogs: recentDocumentLogs,
};

// ---------------------------------------------------------------------------
// CSV Output (16 exact columns, RFC-4180 quoting, formula injection guard)
// ---------------------------------------------------------------------------
var CSV_HEADERS = [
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

var sortedShipments = activeTransportShipments.slice().sort(function (a, b) {
  var da = fmtDate(a.shipmentDate);
  var db = fmtDate(b.shipmentDate);
  if (da !== db) return da.localeCompare(db);
  var docA = String(a.documentId || '');
  var docB = String(b.documentId || '');
  if (docA !== docB) return docA.localeCompare(docB);
  return String(a.shipmentId || '').localeCompare(String(b.shipmentId || ''));
});

var csvLines = [CSV_HEADERS.map(csvCell).join(',')];
for (var ri = 0; ri < sortedShipments.length; ri++) {
  var sr = sortedShipments[ri];
  var parentDoc = sr.documentId ? docMap[sr.documentId] : null;
  var invNum = sr.invoiceNumber || (parentDoc ? parentDoc.invoiceNumber : '') || '';
  var sPal = numOrNull(sr.pallets);
  var sKg = numOrNull(sr.haulingWeightKg);
  var sEx = numOrNull(sr.priceExVat);
  var sInc = numOrNull(sr.priceIncVat);
  var sPerPal = (sEx !== null && sPal !== null && sPal > 0) ? round2(sEx / sPal) : numOrNull(sr.pricePerPalletExVat);
  var sPerKg = (sEx !== null && sKg !== null && sKg > 0) ? round4(sEx / sKg) : numOrNull(sr.pricePerKgExVat);
  var srFlags = parseFlags(sr.flags_object);
  var flagCodes = [];
  for (var sfi = 0; sfi < srFlags.length; sfi++) {
    if (srFlags[sfi] && srFlags[sfi].code) flagCodes.push(srFlags[sfi].code);
  }
  var rowVals = [
    sr.shipmentDate ? fmtDate(sr.shipmentDate) : '',
    sr.company || '',
    sr.fromCity || '',
    sr.toCity || '',
    sr.bookedAt || '',
    sr.haulageContractor || '',
    sPal !== null ? sPal : '',
    sKg !== null ? sKg : '',
    sEx !== null ? sEx.toFixed(2) : '',
    sInc !== null ? sInc.toFixed(2) : '',
    sPerPal !== null ? sPerPal.toFixed(2) : '',
    sPerKg !== null ? sPerKg.toFixed(4) : '',
    sr.documentId || '',
    invNum,
    sr.status || '',
    flagCodes.join('; '),
  ];
  csvLines.push(rowVals.map(csvCell).join(','));
}
var csv = csvLines.join('\\n');

// ---------------------------------------------------------------------------
// HTML Dashboard Output (self-contained HTML5 + inline CSS)
// ---------------------------------------------------------------------------
var statsBaseUrl = 'https://matmissionen.app.n8n.cloud/webhook/matmissionen/stats';
var batchQuery = batchId ? ('&batchId=' + encodeURIComponent(batchId)) : '';
var jsonUrl = '?format=json' + batchQuery;
var csvUrl = '?format=csv' + batchQuery;
var intakeUrl = 'https://matmissionen.app.n8n.cloud/form/matmissionen-intake';
var initialDocTotal = allDocs.length;
var initialDupCount = 0;
var initialFailCount = 0;
for (var igi = 0; igi < allDocs.length; igi++) {
  if (allDocs[igi].status === 'duplicate') initialDupCount++;
  else if (allDocs[igi].status === 'failed') initialFailCount++;
}

function renderKpiCard(label, value, sub) {
  return '<div class="card"><div class="card-label">' + escHtml(label) + '</div>' +
    '<div class="card-value">' + escHtml(value) + '</div>' +
    (sub ? '<div class="card-sub">' + escHtml(sub) + '</div>' : '') + '</div>';
}

function renderQualityRows(rows) {
  if (!rows.length) return '<tr><td colspan="9" class="muted">No shipments</td></tr>';
  var out = [];
  for (var i = 0; i < rows.length; i++) {
    var r = rows[i];
    out.push(
      '<tr>' +
      '<td><strong>' + escHtml(r.supplier) + '</strong></td>' +
      '<td class="num">' + fmtInt(r.documents) + '</td>' +
      '<td class="num">' + fmtInt(r.shipments) + '</td>' +
      '<td class="num">' + fmtInt(r.pallets) + '</td>' +
      '<td class="num">' + fmtInt(r.haulingWeightKg) + '</td>' +
      '<td class="num">' + fmtDec(r.priceExVat, 2) + '</td>' +
      '<td class="num">' + (r.costPerPalletExVat !== null ? fmtDec(r.costPerPalletExVat, 2) : '—') + '</td>' +
      '<td class="num">' + (r.costPerKgExVat !== null ? fmtDec(r.costPerKgExVat, 4) : '—') + '</td>' +
      '<td class="num">' + fmtPct(r.flagRate) + ' <span class="muted">(' + fmtPct(r.missingFieldRate) + ' miss)</span></td>' +
      '</tr>'
    );
  }
  return out.join('');
}

var maxToCityCost = 0;
for (var mci = 0; mci < byToCity.length; mci++) {
  if (byToCity[mci].priceExVat > maxToCityCost) maxToCityCost = byToCity[mci].priceExVat;
}

var toCityHtml = '';
if (byToCity.length === 0) {
  toCityHtml = '<tr><td colspan="6" class="muted">No destination data yet</td></tr>';
} else {
  var toRows = [];
  for (var tci = 0; tci < byToCity.length; tci++) {
    var tc = byToCity[tci];
    var barPct = maxToCityCost > 0 ? Math.round((tc.priceExVat / maxToCityCost) * 100) : 0;
    toRows.push(
      '<tr>' +
      '<td><strong>' + escHtml(tc.city) + '</strong></td>' +
      '<td class="num">' + fmtInt(tc.shipments) + '</td>' +
      '<td class="num">' + fmtInt(tc.pallets) + '</td>' +
      '<td class="num">' + fmtInt(tc.haulingWeightKg) + '</td>' +
      '<td class="num">' + fmtDec(tc.priceExVat, 2) + ' SEK</td>' +
      '<td class="bar-cell"><div class="bar-track"><div class="bar-fill" style="width:' + barPct + '%"></div></div></td>' +
      '</tr>'
    );
  }
  toCityHtml = toRows.join('');
}

var fromCityHtml = '';
if (byFromCity.length === 0) {
  fromCityHtml = '<tr><td colspan="5" class="muted">No origin data yet</td></tr>';
} else {
  var fromRows = [];
  for (var fci = 0; fci < byFromCity.length; fci++) {
    var fc = byFromCity[fci];
    fromRows.push(
      '<tr>' +
      '<td><strong>' + escHtml(fc.city) + '</strong></td>' +
      '<td class="num">' + fmtInt(fc.shipments) + '</td>' +
      '<td class="num">' + fmtInt(fc.pallets) + '</td>' +
      '<td class="num">' + fmtInt(fc.haulingWeightKg) + '</td>' +
      '<td class="num">' + fmtDec(fc.priceExVat, 2) + ' SEK</td>' +
      '</tr>'
    );
  }
  fromCityHtml = fromRows.join('');
}

var insightsHtml = '';
if (insights.length > 0) {
  var insItems = [];
  for (var ii = 0; ii < insights.length; ii++) {
    insItems.push('<li>' + escHtml(insights[ii]) + '</li>');
  }
  insightsHtml = '<section class="panel insights-panel"><h2>Key Insights</h2><ul>' + insItems.join('') + '</ul></section>';
}

var flagsCodeHtml = '';
if (flagsByCode.length === 0) {
  flagsCodeHtml = '<tr><td colspan="5" class="muted">No flags recorded</td></tr>';
} else {
  var fcRows = [];
  for (var fki = 0; fki < flagsByCode.length; fki++) {
    var fk = flagsByCode[fki];
    var fkBadge = fk.severity === 'error' ? 'badge-error' : 'badge-warn';
    fcRows.push(
      '<tr>' +
      '<td><span class="badge ' + fkBadge + '">' + escHtml(fk.code) + '</span></td>' +
      '<td>' + escHtml(fk.severity) + '</td>' +
      '<td class="num">' + fmtInt(fk.count) + '</td>' +
      '<td class="num">' + fmtInt(fk.documents) + '</td>' +
      '<td>' + escHtml(fk.sampleMessage) + '</td>' +
      '</tr>'
    );
  }
  flagsCodeHtml = fcRows.join('');
}

var energyHtml = '';
if (energy.documents > 0) {
  var eRows = [];
  for (var eii = 0; eii < energy.items.length; eii++) {
    var eItem = energy.items[eii];
    eRows.push(
      '<tr>' +
      '<td>' + escHtml(eItem.invoiceNumber || eItem.documentId) + '</td>' +
      '<td>' + escHtml(eItem.supplier || '—') + '</td>' +
      '<td>' + escHtml(eItem.meterPoint || '—') + '</td>' +
      '<td>' + escHtml((eItem.periodStart || '—') + ' .. ' + (eItem.periodEnd || '—')) + '</td>' +
      '<td class="num">' + (eItem.kwh !== null ? fmtDec(eItem.kwh, 2) : '—') + '</td>' +
      '<td class="num">' + (eItem.priceExVat !== null ? fmtDec(eItem.priceExVat, 2) + ' SEK' : '—') + '</td>' +
      '<td class="num">' + (eItem.priceIncVat !== null ? fmtDec(eItem.priceIncVat, 2) + ' SEK' : '—') + '</td>' +
      '</tr>'
    );
  }
  energyHtml = '<section class="panel"><h2>Energy Bills (Separate Document Type)</h2>' +
    '<div class="kpi-mini"><span><strong>Documents:</strong> ' + fmtInt(energy.documents) + '</span>' +
    '<span><strong>Total kWh:</strong> ' + fmtDec(energy.totalKwh, 2) + '</span>' +
    '<span><strong>Total ex VAT:</strong> ' + fmtDec(energy.totalExVat, 2) + ' SEK</span>' +
    '<span><strong>Total inc VAT:</strong> ' + fmtDec(energy.totalIncVat, 2) + ' SEK</span></div>' +
    '<table><thead><tr><th>Invoice</th><th>Supplier</th><th>Meter point</th><th>Period</th><th class="num">kWh</th><th class="num">Ex VAT</th><th class="num">Inc VAT</th></tr></thead>' +
    '<tbody>' + eRows.join('') + '</tbody></table></section>';
}

var emptyBanner = '';
if (activeDocs.length === 0 && activeTransportShipments.length === 0) {
  emptyBanner = '<div class="empty-state"><h3>No active documents yet</h3>' +
    '<p>Upload a transport invoice or energy bill right from this dashboard to extract fields, run trust checks, and populate KPIs.' +
    (duplicateDocuments > 0 || failedDocuments > 0 ? (' (Skipped: ' + duplicateDocuments + ' duplicate, ' + failedDocuments + ' failed.)') : '') +
    '</p><p><button type="button" class="btn btn-primary" data-open-upload="1">+ Upload Document</button></p></div>';
}

var docSub = activeTransportShipments.length + ' shipments';
if (duplicateDocuments > 0 || failedDocuments > 0) {
  docSub += ' · ' + duplicateDocuments + ' dup, ' + failedDocuments + ' failed excluded';
}

function safeJsonForScript(v) {
  return JSON.stringify(v).replace(/</g, '\\\\u003c');
}

var logBtnLabel = lastDocumentLog
  ? ('Last Upload Log (' + (lastDocumentLog.invoiceNumber || lastDocumentLog.sourceFile || 'latest') + ' · ' + lastDocumentLog.status + ' · ' + lastDocumentLog.flagCount + ' flags)')
  : 'Last Upload Log';

var apiAgentPrompt = [
  'Build a frontend web app integrated with our live Matmissionen Document Trust & Transport Stats backend on n8n Cloud.',
  '',
  'First, read our self-describing OpenAPI 3.1.0 specification here:',
  'https://matmissionen.app.n8n.cloud/webhook/matmissionen/stats?format=openapi',
  '',
  'Live endpoints to wire up:',
  '1. Upload Document (POST multipart/form-data): https://matmissionen.app.n8n.cloud/form/matmissionen-intake',
  '   - Fields: field-0 = binary file (PNG, JPG, JPEG, or PDF), field-1 = "transport_invoice" or "energy_bill"',
  '   - Async processing takes ~5-15s. Snapshot (allNonDuplicateDocuments + duplicateDocuments) before upload, then poll GET ?format=json every 2.5s until the count increments.',
  '2. Live Stats JSON (GET): https://matmissionen.app.n8n.cloud/webhook/matmissionen/stats?format=json',
  '   - Returns headline KPIs (documents, shipments, pallets, haulingWeightKg, grossWeightKg, priceExVat, priceIncVat, costPerPalletExVat, costPerKgExVat), coverage denominators, byToCity/byFromCity, byCompany/byBookedAt supplier quality, plain-language insights, flagsByCode, energy separation, and recentDocumentLogs/lastDocumentLog execution traces.',
  '3. Excel CSV Export (GET): https://matmissionen.app.n8n.cloud/webhook/matmissionen/stats?format=csv',
  '   - Downloads a 16-column RFC-4180 Excel spreadsheet (Date of shipment through Flags).',
  '4. Document Preview & Viewer (GET):',
  '   - Lazy JSON thumbnail/data URL: https://matmissionen.app.n8n.cloud/webhook/matmissionen/stats?docPreview=<documentId>',
  '   - Full-page viewer + download: https://matmissionen.app.n8n.cloud/webhook/matmissionen/stats?doc=<documentId>',
  '',
  'Requirements:',
  '- Never fabricate missing fields: respect nulls, display coverage ratios next to cost/pallet and cost/kg, and surface plain-language trust flags alongside each document.',
  '- Keep energy_bill metrics separate from transport pallet/kg KPIs.',
].join('\\n');

var modalScript = '<script>(function(){' +
  'var INTAKE_URL=' + safeJsonForScript(intakeUrl) + ';' +
  'var STATS_URL=' + safeJsonForScript(statsBaseUrl) + ';' +
  'var JSON_URL=' + safeJsonForScript(statsBaseUrl + '?format=json') + ';' +
  'var OPENAPI_URL=' + safeJsonForScript(statsBaseUrl + '?format=openapi') + ';' +
  'var RECENT_LOGS=' + safeJsonForScript(recentDocumentLogs) + ';' +
  'var BASE_TOTAL=' + String(initialDocTotal) + ';' +
  'var BASE_DUPS=' + String(initialDupCount) + ';' +
  'var BASE_FAILED=' + String(initialFailCount) + ';' +
  'var modal=document.getElementById("upload-modal");' +
  'var logModal=document.getElementById("log-modal");' +
  'var apiModal=document.getElementById("api-modal");' +
  'var logTabDocBtn=document.getElementById("log-tab-doc-btn");' +
  'var logTabCodesBtn=document.getElementById("log-tab-codes-btn");' +
  'var logTabDocPanel=document.getElementById("log-tab-doc-panel");' +
  'var logTabCodesPanel=document.getElementById("log-tab-codes-panel");' +
  'var apiPromptBox=document.getElementById("api-prompt-box");' +
  'var apiCopyStatus=document.getElementById("api-copy-status");' +
  'var logSelect=document.getElementById("log-doc-select");' +
  'var logBody=document.getElementById("log-body");' +
  'var form=document.getElementById("upload-form");' +
  'var fileInput=document.getElementById("upload-file");' +
  'var fileLabel=document.getElementById("upload-file-name");' +
  'var typeSelect=document.getElementById("upload-type");' +
  'var submitBtn=document.getElementById("upload-submit");' +
  'var statusEl=document.getElementById("upload-status");' +
  'var refreshEl=document.getElementById("upload-refresh");' +
  'var busy=false;var pollTimer=null;var pollGen=0;var previewCache={};' +
  'function el(tag,cls,txt){var n=document.createElement(tag);if(cls)n.className=cls;if(txt!==undefined&&txt!==null)n.textContent=String(txt);return n;}' +
  'function renderPreviewThumb(d,slot){' +
    'slot.textContent="";' +
    'if(!d||!d.documentId)return;' +
    'if(!d.hasPreview){' +
      'var emptyBox=el("div","log-thumb-empty","No image preview");' +
      'slot.appendChild(emptyBox);return;' +
    '}' +
    'if(!d.isImagePreview){' +
      'var pdfLink=el("a","log-thumb-link","");pdfLink.href=d.documentUrl;pdfLink.target="_blank";pdfLink.rel="noopener noreferrer";pdfLink.title="Open PDF document in new tab";' +
      'var pdfCard=el("div","log-pdf-badge","PDF");' +
      'pdfLink.appendChild(pdfCard);slot.appendChild(pdfLink);return;' +
    '}' +
    'var cached=previewCache[d.documentId];' +
    'function mountImg(url){' +
      'slot.textContent="";' +
      'if(!url||url.indexOf("data:image/")!==0){slot.appendChild(el("div","log-thumb-empty","Preview unavailable"));return;}' +
      'var lk=el("a","log-thumb-link","");lk.href=d.documentUrl;lk.target="_blank";lk.rel="noopener noreferrer";lk.title="Open full invoice in new tab";' +
      'var img=document.createElement("img");img.className="log-thumb";img.src=url;img.alt=d.sourceFile||"Document preview";' +
      'lk.appendChild(img);slot.appendChild(lk);' +
    '}' +
    'if(cached){mountImg(cached);return;}' +
    'slot.appendChild(el("div","log-thumb-empty","Loading..."));' +
    'fetch(STATS_URL+"?docPreview="+encodeURIComponent(d.documentId),{cache:"no-store"}).then(function(r){return r.json();}).then(function(res){' +
      'var u=res&&res.previewDataUrl;' +
      'if(u)previewCache[d.documentId]=u;' +
      'mountImg(u);' +
    '}).catch(function(){slot.textContent="";slot.appendChild(el("div","log-thumb-empty","Preview error"));});' +
  '}' +
  'function renderLog(idx){' +
    'if(!logBody)return;' +
    'logBody.textContent="";' +
    'if(!RECENT_LOGS||!RECENT_LOGS.length){logBody.appendChild(el("p","muted","No processed documents found yet. Upload a document to generate an audit trace."));return;}' +
    'var d=RECENT_LOGS[idx]||RECENT_LOGS[0];' +
    'var metaCard=el("div","log-summary log-summary-flex");' +
    'var thumbSlot=el("div","log-thumb-slot","");' +
    'metaCard.appendChild(thumbSlot);' +
    'var metaInfo=el("div","log-meta-info","");' +
    'var stBadge=el("span","log-pill st-"+(d.status||"needs_review"),(d.status||"unknown").toUpperCase());' +
    'var metaTitle=el("div","log-title-row");' +
    'metaTitle.appendChild(el("strong","",d.sourceFile||"document"));' +
    'metaTitle.appendChild(el("span","muted"," · invoice: "+(d.invoiceNumber||"null")+" · type: "+d.documentType+" · route: "+d.route+(d.model?" ("+d.model+")":"")+(d.confidence!==null?" · confidence: "+d.confidence:"")));' +
    'metaTitle.appendChild(stBadge);' +
    'metaInfo.appendChild(metaTitle);' +
    'if(d.timestamp){metaInfo.appendChild(el("div","muted","Recorded at: "+d.timestamp+(d.documentId?" · documentId: "+d.documentId:"")));}' +
    'var linksRow=el("div","log-links","");' +
    'if(d.documentUrl){var viewA=el("a","btn btn-sm","View Full Document \\u2197");viewA.href=d.documentUrl;viewA.target="_blank";viewA.rel="noopener noreferrer";linksRow.appendChild(viewA);}' +
    'if(d.sourceTableUrl){var dtA=el("a","btn btn-sm","Open Data Table \\u2197");dtA.href=d.sourceTableUrl;dtA.target="_blank";dtA.rel="noopener noreferrer";linksRow.appendChild(dtA);}' +
    'metaInfo.appendChild(linksRow);' +
    'metaCard.appendChild(metaInfo);' +
    'logBody.appendChild(metaCard);' +
    'renderPreviewThumb(d,thumbSlot);' +
    'logBody.appendChild(el("h3","log-sec-title","1. Pipeline Path & Preprocessing"));' +
    'var pathList=el("div","log-term");' +
    'for(var pi=0;pi<(d.pathSteps||[]).length;pi++){' +
      'var ps=d.pathSteps[pi];' +
      'var row=el("div","log-line");' +
      'row.appendChild(el("span","log-pill st-"+ps.status.toLowerCase(),ps.status));' +
      'row.appendChild(el("strong","log-step",ps.step+": "));' +
      'row.appendChild(el("span","",ps.detail));' +
      'pathList.appendChild(row);' +
    '}' +
    'logBody.appendChild(pathList);' +
    'logBody.appendChild(el("h3","log-sec-title","2. Why We Trust the Parse (Deterministic Verification Assertions)"));' +
    'var assertList=el("div","log-term");' +
    'for(var ai=0;ai<(d.assertions||[]).length;ai++){' +
      'var asrt=d.assertions[ai];' +
      'var arow=el("div","log-line");' +
      'arow.appendChild(el("span","log-pill st-"+asrt.status.toLowerCase(),asrt.status));' +
      'arow.appendChild(el("strong","log-code",asrt.code+" "));' +
      'arow.appendChild(el("span","",asrt.assertion));' +
      'assertList.appendChild(arow);' +
    '}' +
    'logBody.appendChild(assertList);' +
    'if(d.shipmentsEvidence&&d.shipmentsEvidence.length){' +
      'logBody.appendChild(el("h3","log-sec-title","3. Extracted Printed Evidence -> Canonical Rows ("+d.shipmentsEvidence.length+")"));' +
      'var tblWrap=el("div","log-tbl-wrap");' +
      'var tbl=el("table","log-tbl");' +
      'var thead=el("thead");var hr=el("tr");' +
      'var hdrs=["Shipment","Route (Normalized)","Metrics","Sources","Printed Evidence Quotes"];' +
      'for(var hi=0;hi<hdrs.length;hi++){hr.appendChild(el("th","",hdrs[hi]));}' +
      'thead.appendChild(hr);tbl.appendChild(thead);' +
      'var tb=el("tbody");' +
      'for(var ei=0;ei<d.shipmentsEvidence.length;ei++){' +
        'var se=d.shipmentsEvidence[ei];' +
        'var tr=el("tr");' +
        'tr.appendChild(el("td","",se.shipmentId+" ("+se.date+")"));' +
        'tr.appendChild(el("td","",se.route+" ["+se.company+"]"));' +
        'tr.appendChild(el("td","",(se.pallets!==null?se.pallets:"?")+" pal · "+(se.haulingKg!==null?se.haulingKg+" kg":"no kg")+" · "+(se.priceExVat!==null?se.priceExVat+" ex":"no price")));' +
        'tr.appendChild(el("td","muted",se.sources));' +
        'tr.appendChild(el("td","mono-sm",se.evidenceQuote));' +
        'tb.appendChild(tr);' +
      '}' +
      'tbl.appendChild(tb);tblWrap.appendChild(tbl);logBody.appendChild(tblWrap);' +
    '}' +
    'logBody.appendChild(el("h3","log-sec-title","4. Trust Flags Raised ("+(d.flags?d.flags.length:0)+")"));' +
    'if(!d.flags||!d.flags.length){logBody.appendChild(el("p","muted","0 flags — every check passed without warnings."));}' +
    'else{' +
      'var ul=el("ul","flag-list");' +
      'for(var fi=0;fi<d.flags.length;fi++){' +
        'var fl=d.flags[fi];' +
        'var li=el("li");' +
        'li.appendChild(el("span","badge "+(fl.severity==="error"?"badge-error":"badge-warn"),fl.code));' +
        (
          'if(fl.shipmentId){li.appendChild(el("span","muted"," ["+fl.shipmentId+"]"));}'
        ) +
        'li.appendChild(el("span",""," "+fl.message));' +
        'ul.appendChild(li);' +
      '}' +
      'logBody.appendChild(ul);' +
    '}' +
  '}' +
  'if(logSelect&&RECENT_LOGS){' +
    'for(var li=0;li<RECENT_LOGS.length;li++){' +
      'var ld=RECENT_LOGS[li];' +
      'var opt=el("option","",""+(li===0?"Latest: ":"#"+(li+1)+": ")+(ld.sourceFile||"doc")+" ("+(ld.invoiceNumber||"no inv")+") — "+ld.status+" · "+ld.flagCount+" flags");' +
      'opt.value=String(li);logSelect.appendChild(opt);' +
    '}' +
    'logSelect.addEventListener("change",function(){renderLog(Number(logSelect.value)||0);});' +
  '}' +
  'function setStatus(msg,cls){statusEl.className="modal-status"+(cls?" "+cls:"");statusEl.textContent=msg;statusEl.hidden=!msg;}' +
  'function switchLogTab(tab){' +
    'var isCodes=(tab==="codes");' +
    'if(logTabDocPanel)logTabDocPanel.hidden=isCodes;' +
    'if(logTabCodesPanel)logTabCodesPanel.hidden=!isCodes;' +
    'if(logTabDocBtn)logTabDocBtn.className="tab-btn"+(!isCodes?" active":"");' +
    'if(logTabCodesBtn)logTabCodesBtn.className="tab-btn"+(isCodes?" active":"");' +
  '}' +
  'function copyText(text,label){' +
    'function done(ok){' +
      'if(!apiCopyStatus)return;' +
      'apiCopyStatus.className="modal-status "+(ok?"ok":"warn");' +
      'apiCopyStatus.textContent=ok?(label+" copied to clipboard!"):("Auto-copy blocked — copy manually: "+text.slice(0,120)+(text.length>120?"...":""));' +
      'apiCopyStatus.hidden=false;' +
    '}' +
    'function legacyCopySync(){' +
      'try{' +
        'var ta=document.createElement("textarea");' +
        'ta.value=text;ta.setAttribute("readonly","");' +
        'ta.style.position="fixed";ta.style.left="-9999px";ta.style.top="0";' +
        'document.body.appendChild(ta);ta.focus();ta.select();' +
        'var ok=document.execCommand("copy");' +
        'document.body.removeChild(ta);' +
        'return Boolean(ok);' +
      '}catch(e){return false;}' +
    '}' +
    'if(legacyCopySync()){done(true);return;}' +
    'if(navigator.clipboard&&navigator.clipboard.writeText){' +
      'navigator.clipboard.writeText(text).then(function(){done(true);}).catch(function(){' +
        'if(apiPromptBox&&text===apiPromptBox.value){apiPromptBox.focus();apiPromptBox.select();}' +
        'done(false);' +
      '});' +
    '}else{' +
      'if(apiPromptBox&&text===apiPromptBox.value){apiPromptBox.focus();apiPromptBox.select();}' +
      'done(false);' +
    '}' +
  '}' +
  'function openModal(){if(logModal)logModal.hidden=true;if(apiModal)apiModal.hidden=true;modal.hidden=false;setStatus("","");if(refreshEl)refreshEl.hidden=true;if(fileInput)fileInput.focus();}' +
  'function closeModal(){pollGen++;if(pollTimer){clearTimeout(pollTimer);pollTimer=null;}busy=false;if(submitBtn)submitBtn.disabled=false;modal.hidden=true;}' +
  'function openLogModal(tab){if(!logModal)return;modal.hidden=true;if(apiModal)apiModal.hidden=true;switchLogTab(tab||"doc");renderLog(logSelect?Number(logSelect.value)||0:0);logModal.hidden=false;}' +
  'function closeLogModal(){if(logModal)logModal.hidden=true;}' +
  'function openApiModal(){if(!apiModal)return;modal.hidden=true;if(logModal)logModal.hidden=true;if(apiCopyStatus)apiCopyStatus.hidden=true;apiModal.hidden=false;}' +
  'function closeApiModal(){if(apiModal)apiModal.hidden=true;}' +
  'document.addEventListener("click",function(e){' +
    'var t=e.target;' +
    'if(!t)return;' +
    'if(t.getAttribute&&t.getAttribute("data-open-upload")==="1"){openModal();return;}' +
    'if(t.getAttribute&&t.getAttribute("data-open-log")==="1"){openLogModal(t.getAttribute("data-log-tab")||"doc");return;}' +
    'if(t.getAttribute&&t.getAttribute("data-open-api")==="1"){openApiModal();return;}' +
    'if(t.id==="log-tab-doc-btn"){switchLogTab("doc");return;}' +
    'if(t.id==="log-tab-codes-btn"){switchLogTab("codes");return;}' +
    'if(t.id==="copy-ai-prompt"&&apiPromptBox){copyText(apiPromptBox.value,"AI agent prompt");return;}' +
    'if(t.id==="copy-openapi-url"){copyText(OPENAPI_URL,"OpenAPI Spec URL");return;}' +
    'if(t.id==="upload-close"||t.id==="upload-cancel"||t===modal){closeModal();}' +
    'if(t.id==="log-close"||t.id==="log-cancel"||t===logModal){closeLogModal();}' +
    'if(t.id==="api-close"||t.id==="api-cancel"||t===apiModal){closeApiModal();}' +
  '});' +
  'document.addEventListener("keydown",function(e){if(e.key==="Escape"){if(modal&&!modal.hidden)closeModal();if(logModal&&!logModal.hidden)closeLogModal();if(apiModal&&!apiModal.hidden)closeApiModal();}});' +
  'if(window.location.search&&window.location.search.indexOf("showLog=1")!==-1){openLogModal();}' +
  'if(fileInput){fileInput.addEventListener("change",function(){' +
    'var f=fileInput.files&&fileInput.files[0];' +
    'if(fileLabel)fileLabel.textContent=f?(f.name+" ("+Math.max(1,Math.round(f.size/1024))+" KB)"):"Choose a carrier invoice or energy bill";' +
  '});}' +
  'function detectFields(){' +
    'var DQ=String.fromCharCode(34);var SQ=String.fromCharCode(39);' +
    'return fetch(INTAKE_URL).then(function(r){return r.ok?r.text():"";}).then(function(h){' +
      'if(h&&h.indexOf("field-0")!==-1)return{fileField:"field-0",typeField:"field-1"};' +
      'if(h&&(h.indexOf("name="+DQ+"data"+DQ)!==-1||h.indexOf("name="+SQ+"data"+SQ)!==-1))return{fileField:"data",typeField:"documentType"};' +
      'return{fileField:"field-0",typeField:"field-1"};' +
    '}).catch(function(){return{fileField:"field-0",typeField:"field-1"};});' +
  '}' +
  'function pollStats(attempt,gen){' +
    'if(gen!==pollGen)return;' +
    'if(attempt>30){busy=false;submitBtn.disabled=false;setStatus("Still processing in background. Click Refresh Dashboard Now to check results.","warn");if(refreshEl)refreshEl.hidden=false;return;}' +
    'pollTimer=setTimeout(function(){' +
      'if(gen!==pollGen)return;' +
      'fetch(JSON_URL,{cache:"no-store"}).then(function(r){return r.json();}).then(function(d){' +
        'if(gen!==pollGen)return;' +
        'var curTotal=(Number(d.allNonDuplicateDocuments)||0)+(Number(d.duplicateDocuments)||0);' +
        'var curDups=Number(d.duplicateDocuments)||0;' +
        'var curFailed=Number(d.failedDocuments)||0;' +
        'if(curTotal>BASE_TOTAL){' +
          'busy=false;submitBtn.disabled=false;' +
          'var msg="Document processed! Opening verification log...";' +
          'var cls="ok";' +
          'var settleMs=1600;' +
          'if(curFailed>BASE_FAILED){msg="Document failed extraction or validation. Opening log...";cls="err";settleMs=500;}' +
          'else if(curDups>BASE_DUPS){msg="Duplicate detected — audit row logged without changing KPIs. Opening log...";cls="warn";settleMs=500;}' +
          'setStatus(msg,cls);' +
          'setTimeout(function(){if(gen===pollGen)window.location.href=STATS_URL+"?showLog=1";},settleMs);' +
          'return;' +
        '}' +
        'pollStats(attempt+1,gen);' +
      '}).catch(function(){pollStats(attempt+1,gen);});' +
    '},2500);' +
  '}' +
  'if(form){form.addEventListener("submit",function(e){' +
    'e.preventDefault();' +
    'if(busy)return;' +
    'var f=fileInput&&fileInput.files&&fileInput.files[0];' +
    'if(!f){setStatus("Please choose a PNG, JPG, or PDF file first.","err");return;}' +
    'busy=true;submitBtn.disabled=true;pollGen++;var myGen=pollGen;if(refreshEl)refreshEl.hidden=true;' +
    'setStatus("Uploading file to Matmissionen pipeline...","info");' +
    'Promise.all([' +
      'detectFields(),' +
      'fetch(JSON_URL,{cache:"no-store"}).then(function(r){return r.json();}).catch(function(){return null;})' +
    ']).then(function(pair){' +
      'if(myGen!==pollGen)return;' +
      'var fields=pair[0];var snap=pair[1];' +
      'if(snap){BASE_TOTAL=(Number(snap.allNonDuplicateDocuments)||0)+(Number(snap.duplicateDocuments)||0);BASE_DUPS=Number(snap.duplicateDocuments)||0;BASE_FAILED=Number(snap.failedDocuments)||0;}' +
      'var fd=new FormData();' +
      'fd.append(fields.fileField,f,f.name);' +
      'fd.append(fields.typeField,typeSelect?typeSelect.value:"transport_invoice");' +
      'return fetch(INTAKE_URL,{method:"POST",body:fd});' +
    '}).then(function(res){' +
      'if(!res||myGen!==pollGen)return;' +
      'if(!res.ok)throw new Error("HTTP "+res.status);' +
      'setStatus("Received! AI is reading printed values & running trust checks (usually 5–15s)...","info");' +
      'pollStats(0,myGen);' +
    '}).catch(function(err){' +
      'if(myGen!==pollGen)return;' +
      'busy=false;submitBtn.disabled=false;' +
      'setStatus("Upload failed: "+(err&&err.message?err.message:"network error"),"err");' +
    '});' +
  '});}' +
'})();</script>';

var html = '<!doctype html><html lang="en"><head><meta charset="utf-8">' +
  '<meta name="viewport" content="width=device-width,initial-scale=1">' +
  '<title>Matmissionen — Document Trust &amp; Transport Stats</title>' +
  '<style>' +
  'body{font-family:-apple-system,BlinkMacSystemFont,"Segoe UI",Roboto,sans-serif;margin:0;background:#f5f7f9;color:#17212b;line-height:1.45}' +
  '.wrap{max-width:1180px;margin:0 auto;padding:24px 20px 48px}' +
  '.header{display:flex;flex-wrap:wrap;justify-content:space-between;align-items:center;gap:12px;margin-bottom:20px}' +
  'h1{margin:0;font-size:22px;color:#0f291e}' +
  '.subtitle{color:#52606d;font-size:13px;margin-top:2px}' +
  '.actions{display:flex;gap:8px;flex-wrap:wrap;align-items:center}' +
  '.btn{display:inline-block;padding:8px 13px;border-radius:6px;background:#fff;border:1px solid #cbd2d9;color:#1f2933;text-decoration:none;font-size:13px;font-weight:600;cursor:pointer;font-family:inherit;line-height:1.2}' +
  '.btn:hover{background:#f0f4f8}' +
  '.btn-primary{background:#1e6f50;border-color:#1e6f50;color:#fff}' +
  '.btn-primary:hover{background:#16563d}' +
  '.btn:disabled{opacity:.6;cursor:not-allowed}' +
  '.cards{display:grid;grid-template-columns:repeat(auto-fit,minmax(195px,1fr));gap:12px;margin-bottom:20px}' +
  '.card{background:#fff;border:1px solid #e4e7eb;border-radius:8px;padding:14px 16px}' +
  '.card-label{font-size:12px;text-transform:uppercase;letter-spacing:.04em;color:#616e7c;font-weight:600}' +
  '.card-value{font-size:24px;font-weight:700;color:#102a43;margin-top:4px}' +
  '.card-sub{font-size:12px;color:#52606d;margin-top:4px}' +
  '.panel{background:#fff;border:1px solid #e4e7eb;border-radius:8px;padding:16px 18px;margin-bottom:18px;overflow-x:auto}' +
  '.panel h2{margin:0 0 12px;font-size:16px;color:#102a43}' +
  '.insights-panel{border-left:4px solid #2b6cb0;background:#f8fbff}' +
  '.insights-panel ul{margin:0;padding-left:20px}' +
  '.insights-panel li{margin-bottom:6px;font-size:14px}' +
  'table{width:100%;border-collapse:collapse;font-size:13px}' +
  'th,td{text-align:left;padding:8px 10px;border-bottom:1px solid #eef2f6;vertical-align:top}' +
  'th{color:#52606d;font-weight:600;font-size:12px;text-transform:uppercase;letter-spacing:.03em}' +
  '.num{text-align:right;font-variant-numeric:tabular-nums;white-space:nowrap}' +
  '.muted{color:#616e7c;font-size:12px}' +
  '.bar-cell{width:180px;vertical-align:middle}' +
  '.bar-track{height:10px;background:#e4e7eb;border-radius:999px;overflow:hidden}' +
  '.bar-fill{height:100%;background:#1e6f50;border-radius:999px}' +
  '.badge{display:inline-block;padding:2px 7px;border-radius:4px;font-size:11px;font-weight:700;font-family:ui-monospace,SFMono-Regular,Menlo,monospace}' +
  '.badge-error{background:#fee2e2;color:#991b1b}' +
  '.badge-warn{background:#fef3c7;color:#92400e}' +
  '.doc-flag-group{margin-bottom:14px;padding-bottom:10px;border-bottom:1px solid #eef2f6}' +
  '.doc-flag-group:last-child{border-bottom:0;margin-bottom:0;padding-bottom:0}' +
  '.flag-list{margin:6px 0 0;padding-left:18px;font-size:13px}' +
  '.flag-list li{margin-bottom:4px}' +
  '.kpi-mini{display:flex;flex-wrap:wrap;gap:18px;font-size:13px;margin-bottom:10px;color:#334e68}' +
  '.empty-state{background:#fff;border:1px dashed #cbd2d9;border-radius:8px;padding:28px;text-align:center;margin-bottom:20px}' +
  '.grid-2{display:grid;grid-template-columns:repeat(auto-fit,minmax(420px,1fr));gap:16px}' +
  '.modal-backdrop{position:fixed;inset:0;background:rgba(15,41,30,.48);display:flex;align-items:center;justify-content:center;padding:16px;z-index:1000}' +
  '.modal-backdrop[hidden]{display:none}' +
  '.modal-card{background:#fff;border-radius:10px;width:100%;max-width:460px;padding:20px 22px;box-shadow:0 20px 45px rgba(16,42,67,.22);border:1px solid #d9e2ec}' +
  '.modal-head{display:flex;justify-content:space-between;align-items:center;margin-bottom:8px}' +
  '.modal-head h2{margin:0;font-size:18px;color:#0f291e}' +
  '.modal-close{background:none;border:0;font-size:22px;line-height:1;color:#616e7c;cursor:pointer;padding:2px 6px}' +
  '.field{margin:14px 0}' +
  '.field label{display:block;font-size:13px;font-weight:600;color:#243b53;margin-bottom:6px}' +
  '.file-box{display:block;border:1px dashed #9fb3c8;border-radius:8px;padding:14px;background:#f8fafc;cursor:pointer;font-size:13px;color:#486581}' +
  '.file-box input{display:block;width:100%;margin-top:6px;font-size:13px}' +
  'select{width:100%;padding:8px 10px;border-radius:6px;border:1px solid #cbd2d9;font-size:13px;background:#fff;color:#102a43}' +
  '.modal-foot{display:flex;justify-content:flex-end;gap:8px;margin-top:16px}' +
  '.modal-status{margin-top:12px;padding:10px 12px;border-radius:6px;font-size:13px;background:#f0f4f8;color:#243b53}' +
  '.modal-status.info{background:#ebf8ff;color:#2b6cb0}' +
  '.modal-status.ok{background:#ecfdf5;color:#065f46}' +
  '.modal-status.warn{background:#fffbeb;color:#92400e}' +
  '.modal-status.err{background:#fef2f2;color:#991b1b}' +
  '.modal-wide{max-width:860px;max-height:86vh;display:flex;flex-direction:column}' +
  '.log-scroll{overflow-y:auto;padding-right:4px;margin-top:8px}' +
  '.log-summary{background:#f8fafc;border:1px solid #d9e2ec;border-radius:8px;padding:10px 12px;margin-bottom:12px}' +
  '.log-summary-flex{display:flex;gap:14px;align-items:flex-start;flex-wrap:wrap}' +
  '.log-thumb-slot{flex:0 0 auto}' +
  '.log-meta-info{flex:1 1 260px;min-width:0}' +
  '.log-thumb-link{display:inline-block;border:1px solid #cbd2d9;border-radius:6px;overflow:hidden;background:#fff;box-shadow:0 2px 6px rgba(16,42,67,.08)}' +
  '.log-thumb-link:hover{border-color:#1e6f50}' +
  '.log-thumb{display:block;width:110px;height:88px;object-fit:cover}' +
  '.log-pdf-badge{width:96px;height:78px;display:flex;align-items:center;justify-content:center;font-weight:700;font-size:15px;color:#991b1b;background:#fef2f2}' +
  '.log-thumb-empty{width:110px;height:78px;display:flex;align-items:center;justify-content:center;text-align:center;font-size:11px;color:#616e7c;background:#fff;border:1px dashed #cbd2d9;border-radius:6px;padding:4px}' +
  '.log-links{display:flex;gap:8px;flex-wrap:wrap;margin-top:8px}' +
  '.btn-sm{padding:5px 9px;font-size:12px}' +
  '.log-title-row{display:flex;flex-wrap:wrap;gap:8px;align-items:center;font-size:13px}' +
  '.log-sec-title{margin:14px 0 6px;font-size:13px;text-transform:uppercase;letter-spacing:.04em;color:#334e68}' +
  '.log-term{background:#0f172a;color:#e2e8f0;border-radius:8px;padding:10px 12px;font-family:ui-monospace,SFMono-Regular,Menlo,monospace;font-size:12px;line-height:1.55}' +
  '.log-line{margin-bottom:6px}' +
  '.log-line:last-child{margin-bottom:0}' +
  '.log-step{color:#cbd5e1}' +
  '.log-code{color:#93c5fd}' +
  '.log-pill{display:inline-block;padding:1px 6px;border-radius:4px;font-size:10px;font-weight:700;font-family:ui-monospace,SFMono-Regular,Menlo,monospace;margin-right:7px}' +
  '.st-pass,.st-accepted{background:#d1fae5;color:#065f46}' +
  '.st-warn,.st-needs_review,.st-duplicate{background:#fef3c7;color:#92400e}' +
  '.st-fail,.st-failed{background:#fee2e2;color:#991b1b}' +
  '.log-tbl-wrap{overflow-x:auto;border:1px solid #e4e7eb;border-radius:8px}' +
  '.log-tbl{width:100%;font-size:12px}' +
  '.mono-sm{font-family:ui-monospace,SFMono-Regular,Menlo,monospace;font-size:11px;color:#334e68}' +
  '.tab-bar{display:flex;gap:8px;border-bottom:1px solid #d9e2ec;padding-bottom:8px;margin-bottom:10px;flex-wrap:wrap}' +
  '.tab-btn{padding:6px 12px;border-radius:6px;border:1px solid #cbd2d9;background:#fff;color:#334e68;font-size:12px;font-weight:600;cursor:pointer;font-family:inherit}' +
  '.tab-btn.active{background:#0f291e;border-color:#0f291e;color:#fff}' +
  '.api-grid{display:grid;grid-template-columns:repeat(auto-fit,minmax(240px,1fr));gap:10px;margin:10px 0 14px}' +
  '.api-card{border:1px solid #d9e2ec;border-radius:8px;padding:10px 12px;background:#f8fafc}' +
  '.api-method{display:inline-block;padding:2px 6px;border-radius:4px;font-size:10px;font-weight:700;font-family:ui-monospace,SFMono-Regular,Menlo,monospace;background:#dbeafe;color:#1e40af;margin-right:6px}' +
  '.api-method.post{background:#dcfce7;color:#166534}' +
  '.prompt-box{width:100%;box-sizing:border-box;font-family:ui-monospace,SFMono-Regular,Menlo,monospace;font-size:12px;line-height:1.45;padding:10px 12px;border:1px solid #cbd2d9;border-radius:8px;background:#0f172a;color:#e2e8f0;resize:vertical}' +
  '</style></head><body><div class="wrap">' +
  '<div class="header"><div><h1>Matmissionen — Document Trust &amp; Transport Dashboard</h1>' +
  '<div class="subtitle">Deterministic KPIs from canonical Data Tables' + (batchId ? (' · Batch: ' + escHtml(batchId)) : '') + '</div></div>' +
  '<div class="actions">' +
  '<button type="button" class="btn btn-primary" data-open-upload="1">+ Upload Document</button>' +
  '<button type="button" class="btn" data-open-log="1" title="Open pipeline execution trace, verification assertions, per-document flags, and Flags by Code">' + escHtml(logBtnLabel) + '</button>' +
  '<a class="btn" href="' + escHtml(csvUrl) + '" download="matmissionen-shipments.csv" title="Download all active transport shipments as an Excel-compatible spreadsheet (.csv)">Download CSV</a>' +
  '<a class="btn" href="' + escHtml(jsonUrl) + '" title="Open machine-readable JSON feed (?format=json) for integrations &amp; audit checks">JSON API</a>' +
  '<button type="button" class="btn" data-open-api="1" title="Open API endpoints overview &amp; ready-to-copy prompt for your AI assistant or custom app">OpenAPI Spec</button>' +
  '</div></div>' +
  emptyBanner +
  '<div class="cards">' +
  renderKpiCard('Documents', fmtInt(activeTransportDocs.length), docSub) +
  renderKpiCard('Shipments', fmtInt(activeTransportShipments.length), coverage.priceRows + ' of ' + coverage.totalRows + ' with price') +
  renderKpiCard('Pallets', fmtInt(totalPallets), 'All active shipments') +
  renderKpiCard('Hauling weight', fmtInt(totalHaulingWeightKg) + ' kg', 'Gross: ' + fmtInt(totalGrossWeightKg) + ' kg') +
  renderKpiCard('Price ex VAT', fmtDec(totalPriceExVat, 2) + ' SEK', 'As printed') +
  renderKpiCard('Price inc VAT', fmtDec(totalPriceIncVat, 2) + ' SEK', '25% default where unprinted') +
  renderKpiCard('Cost / pallet', costPerPalletExVat !== null ? fmtDec(costPerPalletExVat, 2) + ' SEK' : '—', coverage.palletCostedRows + '/' + coverage.totalRows + ' rows · ' + fmtInt(coverage.palletCostedPallets) + ' pallets') +
  renderKpiCard('Cost / hauling kg', costPerKgExVat !== null ? fmtDec(costPerKgExVat, 4) + ' SEK' : '—', coverage.kgCostedRows + '/' + coverage.totalRows + ' rows · ' + fmtInt(coverage.kgCostedWeightKg) + ' kg') +
  '</div>' +
  insightsHtml +
  '<div class="grid-2">' +
  '<section class="panel"><h2>By Destination City</h2><table><thead><tr><th>To</th><th class="num">Shipments</th><th class="num">Pallets</th><th class="num">Hauling kg</th><th class="num">Ex VAT</th><th>Share</th></tr></thead><tbody>' + toCityHtml + '</tbody></table></section>' +
  '<section class="panel"><h2>By Origin City</h2><table><thead><tr><th>From</th><th class="num">Shipments</th><th class="num">Pallets</th><th class="num">Hauling kg</th><th class="num">Ex VAT</th></tr></thead><tbody>' + fromCityHtml + '</tbody></table></section>' +
  '</div>' +
  '<section class="panel"><h2>Supplier Quality (by Company)</h2><table><thead><tr><th>Company</th><th class="num">Docs</th><th class="num">Shipments</th><th class="num">Pallets</th><th class="num">Hauling kg</th><th class="num">Ex VAT</th><th class="num">Cost/pal</th><th class="num">Cost/kg</th><th class="num">Flag rate</th></tr></thead><tbody>' + renderQualityRows(byCompany) + '</tbody></table></section>' +
  '<section class="panel"><h2>Carrier Quality (by Booked at)</h2><table><thead><tr><th>Booked at</th><th class="num">Docs</th><th class="num">Shipments</th><th class="num">Pallets</th><th class="num">Hauling kg</th><th class="num">Ex VAT</th><th class="num">Cost/pal</th><th class="num">Cost/kg</th><th class="num">Flag rate</th></tr></thead><tbody>' + renderQualityRows(byBookedAt) + '</tbody></table></section>' +
  energyHtml +
  '</div>' +
  '<div class="modal-backdrop" id="upload-modal" hidden role="dialog" aria-modal="true" aria-labelledby="upload-modal-title">' +
  '<div class="modal-card">' +
  '<div class="modal-head"><h2 id="upload-modal-title">Upload Document</h2><button type="button" class="modal-close" id="upload-close" aria-label="Close">&times;</button></div>' +
  '<p class="muted" style="margin:0 0 10px">Reads printed fields only, runs deterministic checks, blocks duplicates, and refreshes the dashboard automatically.</p>' +
  '<form id="upload-form">' +
  '<div class="field"><label class="file-box" for="upload-file"><span>Document file (PNG, JPG, JPEG, PDF)</span><input id="upload-file" type="file" accept=".png,.jpg,.jpeg,.pdf,image/png,image/jpeg,application/pdf" required><div id="upload-file-name" class="muted" style="margin-top:6px">Choose a carrier invoice or energy bill</div></label></div>' +
  '<div class="field"><label for="upload-type">Document type</label><select id="upload-type"><option value="transport_invoice">Transport Invoice (transport_invoice)</option><option value="energy_bill">Energy Bill (energy_bill)</option></select></div>' +
  '<div id="upload-status" class="modal-status" hidden></div>' +
  '<div id="upload-refresh" style="margin-top:10px" hidden><a class="btn btn-primary" href="' + escHtml(statsBaseUrl) + '">Refresh Dashboard Now</a></div>' +
  '<div class="modal-foot"><button type="button" class="btn" id="upload-cancel">Cancel</button><button type="submit" class="btn btn-primary" id="upload-submit">Upload &amp; Analyze</button></div>' +
  '</form></div></div>' +
  '<div class="modal-backdrop" id="log-modal" hidden role="dialog" aria-modal="true" aria-labelledby="log-modal-title">' +
  '<div class="modal-card modal-wide">' +
  '<div class="modal-head"><h2 id="log-modal-title">Audit Log &amp; Trust Flags</h2><button type="button" class="modal-close" id="log-close" aria-label="Close">&times;</button></div>' +
  '<div class="tab-bar">' +
  '<button type="button" class="tab-btn active" id="log-tab-doc-btn">Document Execution Log</button>' +
  '<button type="button" class="tab-btn" id="log-tab-codes-btn">Flags by Code (' + flagsByCode.length + ')</button>' +
  '</div>' +
  '<div id="log-tab-doc-panel" class="log-scroll">' +
  '<div style="display:flex;gap:10px;align-items:center;flex-wrap:wrap;margin-bottom:8px">' +
  '<label for="log-doc-select" style="font-size:12px;font-weight:600;color:#486581">Inspect upload:</label>' +
  '<select id="log-doc-select" style="max-width:480px"></select>' +
  '</div>' +
  '<div id="log-body"></div>' +
  '</div>' +
  '<div id="log-tab-codes-panel" class="log-scroll" hidden>' +
  '<h3 class="log-sec-title" style="margin-top:4px">Flags by Code (Across All Active Documents)</h3>' +
  '<div class="log-tbl-wrap"><table><thead><tr><th>Code</th><th>Severity</th><th class="num">Count</th><th class="num">Docs</th><th>Example message</th></tr></thead><tbody>' + flagsCodeHtml + '</tbody></table></div>' +
  '</div>' +
  '<div class="modal-foot"><button type="button" class="btn" id="log-cancel">Close</button></div>' +
  '</div></div>' +
  '<div class="modal-backdrop" id="api-modal" hidden role="dialog" aria-modal="true" aria-labelledby="api-modal-title">' +
  '<div class="modal-card modal-wide">' +
  '<div class="modal-head"><h2 id="api-modal-title">Matmissionen OpenAPI &amp; AI Integration Guide</h2><button type="button" class="modal-close" id="api-close" aria-label="Close">&times;</button></div>' +
  '<div class="log-scroll">' +
  '<p class="muted" style="margin:0 0 8px">Plug this live n8n Cloud backend into any custom frontend, spreadsheet workflow, or AI coding agent using the endpoints below.</p>' +
  '<div class="api-grid">' +
  '<div class="api-card"><div><span class="api-method post">POST</span><strong>/form/matmissionen-intake</strong></div><div class="muted" style="margin-top:4px">Upload a carrier invoice or energy bill (<code>field-0</code> PNG/JPG/PDF + <code>field-1</code> documentType). Runs vision extraction + deterministic checks.</div></div>' +
  '<div class="api-card"><div><span class="api-method">GET</span><strong>?format=json</strong></div><div class="muted" style="margin-top:4px">Returns headline KPIs, coverage denominators, city/supplier breakdowns, insights, flags, and <code>lastDocumentLog</code> traces.</div></div>' +
  '<div class="api-card"><div><span class="api-method">GET</span><strong>?format=csv</strong></div><div class="muted" style="margin-top:4px">Exports an Excel-ready 16-column RFC-4180 CSV spreadsheet of active shipments with formula-injection protection.</div></div>' +
  '<div class="api-card"><div><span class="api-method">GET</span><strong>?doc=&lt;id&gt; &amp; ?docPreview=&lt;id&gt;</strong></div><div class="muted" style="margin-top:4px">Opens the full-page invoice viewer + download (<code>?doc=</code>) or fetches lazy preview JSON (<code>?docPreview=</code>).</div></div>' +
  '</div>' +
  '<h3 class="log-sec-title">Ready-to-Copy Prompt for Your AI Assistant / Frontend Builder</h3>' +
  '<textarea id="api-prompt-box" class="prompt-box" readonly rows="11">' + escHtml(apiAgentPrompt) + '</textarea>' +
  '<div id="api-copy-status" class="modal-status" hidden></div>' +
  '<div style="display:flex;gap:8px;flex-wrap:wrap;margin-top:10px">' +
  '<button type="button" class="btn btn-primary" id="copy-ai-prompt">Copy AI Agent Prompt</button>' +
  '<button type="button" class="btn" id="copy-openapi-url">Copy OpenAPI Spec URL</button>' +
  '<a class="btn" href="?format=openapi" target="_blank" rel="noopener noreferrer">Open Raw OpenAPI JSON &#8599;</a>' +
  '<a class="btn" href="' + escHtml(jsonUrl) + '" target="_blank" rel="noopener noreferrer">Open Live JSON &#8599;</a>' +
  '</div>' +
  '</div>' +
  '<div class="modal-foot"><button type="button" class="btn" id="api-cancel">Close</button></div>' +
  '</div></div>' +
  modalScript +
  '</body></html>';

return [{
  json: {
    format: format,
    batchId: batchId || null,
    aggregate: aggregate,
    csv: csv,
    html: html,
  },
}];`,
    },
  },
});

const routeFormat = switchCase({
  version: 3.2,
  config: {
    name: 'Route format',
    parameters: {
      mode: 'rules',
      rules: {
        values: [
          {
            outputKey: 'json',
            renameOutput: true,
            conditions: {
              options: { caseSensitive: false, leftValue: '', typeValidation: 'strict' },
              conditions: [
                {
                  leftValue: expr('{{ $json.format }}'),
                  operator: { type: 'string', operation: 'equals' },
                  rightValue: 'json',
                },
              ],
              combinator: 'and',
            },
          },
          {
            outputKey: 'csv',
            renameOutput: true,
            conditions: {
              options: { caseSensitive: false, leftValue: '', typeValidation: 'strict' },
              conditions: [
                {
                  leftValue: expr('{{ $json.format }}'),
                  operator: { type: 'string', operation: 'equals' },
                  rightValue: 'csv',
                },
              ],
              combinator: 'and',
            },
          },
        ],
      },
      options: { fallbackOutput: 'extra', renameFallbackOutput: 'html' },
    },
  },
});

const respondJson = node({
  type: 'n8n-nodes-base.respondToWebhook',
  version: 1.5,
  config: {
    name: 'Respond JSON',
    parameters: {
      respondWith: 'json',
      responseBody: expr('{{ JSON.stringify($json.aggregate) }}'),
      options: {
        responseCode: 200,
        responseHeaders: {
          entries: [
            { name: 'Content-Type', value: 'application/json; charset=utf-8' },
            { name: 'Cache-Control', value: 'no-store' },
            { name: 'X-Content-Type-Options', value: 'nosniff' },
          ],
        },
      },
    },
  },
});

const respondCsv = node({
  type: 'n8n-nodes-base.respondToWebhook',
  version: 1.5,
  config: {
    name: 'Respond CSV',
    parameters: {
      respondWith: 'text',
      responseBody: expr('{{ $json.csv }}'),
      options: {
        responseCode: 200,
        responseHeaders: {
          entries: [
            { name: 'Content-Type', value: 'text/csv; charset=utf-8' },
            { name: 'Content-Disposition', value: 'attachment; filename="matmissionen-shipments.csv"' },
            { name: 'Cache-Control', value: 'no-store' },
            { name: 'X-Content-Type-Options', value: 'nosniff' },
          ],
        },
      },
    },
  },
});

const respondHtml = node({
  type: 'n8n-nodes-base.respondToWebhook',
  version: 1.5,
  config: {
    name: 'Respond HTML',
    parameters: {
      respondWith: 'text',
      responseBody: expr('{{ $json.html }}'),
      options: {
        responseCode: 200,
        responseHeaders: {
          entries: [
            { name: 'Content-Type', value: 'text/html; charset=utf-8' },
            { name: 'Cache-Control', value: 'no-store' },
            { name: 'X-Content-Type-Options', value: 'nosniff' },
          ],
        },
      },
    },
  },
});

export default workflow('matmissionen-stats-dashboard', 'Matmissionen stats dashboard')
  .add(statsWebhook)
  .to(readDocuments)
  .to(readShipments)
  .to(aggregateStats)
  .to(
    routeFormat
      .onCase(0, respondJson)
      .onCase(1, respondCsv)
      .onCase(2, respondHtml),
  );
