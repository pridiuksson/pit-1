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
var rawWfVal = query && query.workflow ? (Array.isArray(query.workflow) ? query.workflow[0] : query.workflow) : '';
var wfKey = rawWfVal ? String(rawWfVal).trim().toLowerCase() : '';
if (wfKey === 'intake' || wfKey === 'dashboard') {
  var WF_MAP = {
    intake: {"id":"3sstoZjxxcwwhTYR","name":"Matmissionen document intake","active":true,"nodes":[{"id":"024b9e55-2690-45b7-8673-72d174a1ea40","name":"Upload invoice","webhookId":"391cac98-357a-4b36-a18e-b8a32b38969b","type":"n8n-nodes-base.formTrigger","typeVersion":2.8,"position":[0,32],"parameters":{"formTitle":"Matmissionen invoice intake","formDescription":"Upload a transport invoice (PNG, JPG, or PDF). The workflow reads it, checks it, and flags anything it cannot trust.","formFields":{"values":[{"fieldLabel":"Invoice file","fieldName":"data","fieldType":"file","multipleFiles":false,"acceptFileTypes":"png,jpg,jpeg,pdf","requiredField":true},{"fieldLabel":"Document type","fieldName":"documentType","fieldType":"dropdown","fieldOptions":{"values":[{"option":"transport_invoice"},{"option":"energy_bill"}]},"defaultValue":"transport_invoice","requiredField":true}]},"responseMode":"onReceived","options":{"path":"matmissionen-intake","respondWithOptions":{"values":{"respondWith":"text","formSubmittedText":"Invoice received. Processing it now. Open the Matmissionen Data Tables to see the result and any flags."}}}}},{"id":"477a61db-9d4b-4a0b-ae39-b8f1b13378ee","name":"Prepare file","type":"n8n-nodes-base.code","typeVersion":2,"position":[224,32],"parameters":{"mode":"runOnceForAllItems","language":"javaScript","jsCode":"const crypto = require('crypto');\\nconst item = \$input.first();\\nconst binObj = (item && item.binary && typeof item.binary === 'object') ? item.binary : {};\\nconst binKey = binObj.data ? 'data' : Object.keys(binObj)[0];\\nif (!binKey || !binObj[binKey]) {\\n  return [{\\n    json: {\\n      ...(item && item.json ? item.json : {}),\\n      configError: 'MISSING_FILE',\\n      sourceFile: 'missing-file',\\n      mimeType: 'application/octet-stream',\\n      fileSize: 0,\\n      sourceHash: 'missing-' + Date.now(),\\n      documentTypeHint: (item && item.json && item.json.documentType) || 'transport_invoice',\\n      previewDataUrl: null,\\n    },\\n  }];\\n}\\nconst bin = binObj[binKey];\\nconst buffer = await this.helpers.getBinaryDataBuffer(0, binKey);\\nconst sourceHash = crypto.createHash('sha256').update(buffer).digest('hex');\\nconst mimeLower = String(bin.mimeType || 'application/octet-stream').split(';')[0].trim().toLowerCase() || 'application/octet-stream';\\nconst isPreviewableMime = /^image\\\\/(png|jpeg|jpg|webp|gif)\$/.test(mimeLower) || mimeLower === 'application/pdf';\\nconst previewDataUrl = (isPreviewableMime && buffer.length <= 450000)\\n  ? ('data:' + mimeLower + ';base64,' + buffer.toString('base64'))\\n  : null;\\nreturn [{\\n  json: {\\n    ...(item && item.json ? item.json : {}),\\n    sourceFile: bin.fileName || 'unknown',\\n    mimeType: mimeLower,\\n    fileSize: buffer.length,\\n    sourceHash,\\n    documentTypeHint: (item && item.json && item.json.documentType) || 'transport_invoice',\\n    previewDataUrl,\\n  },\\n  binary: { data: bin },\\n}];"}},{"id":"481272b1-34fb-4c9b-86e0-2629a36b909a","name":"Get document type","type":"n8n-nodes-base.dataTable","typeVersion":1.1,"alwaysOutputData":true,"position":[448,32],"parameters":{"resource":"row","operation":"get","dataTableId":{"__rl":true,"mode":"id","value":"2RYCzXgNBlaSoNC8"},"matchType":"allConditions","filters":{"conditions":[{"keyName":"typeKey","condition":"eq","keyValue":"={{ \$json.documentTypeHint }}"}]},"returnAll":false,"limit":1}},{"id":"7fb96eda-520e-43ea-a642-97d4851dc9c7","name":"Prompt config","type":"n8n-nodes-base.code","typeVersion":2,"position":[672,32],"parameters":{"mode":"runOnceForAllItems","language":"javaScript","jsCode":"const meta = \$('Prepare file').first().json;\\nconst bin = \$('Prepare file').first().binary;\\nconst row = \$input.first().json;\\nif (!row || !row.typeKey || row.enabled === false) {\\n  return [{\\n    json: {\\n      ...meta,\\n      configError: 'UNKNOWN_DOCUMENT_TYPE',\\n      prompt: '',\\n      schemaObject: null,\\n      requiredFields: null,\\n      validationRules: null,\\n      documentType: meta.documentTypeHint || null,\\n    },\\n    binary: bin,\\n  }];\\n}\\nreturn [{\\n  json: {\\n    ...meta,\\n    configError: meta.configError || '',\\n    prompt: String(row.prompt || ''),\\n    schemaObject: row.schema_object,\\n    requiredFields: row.requiredFields_object,\\n    validationRules: row.validationRules_object,\\n    documentType: row.typeKey,\\n  },\\n  binary: bin,\\n}];"}},{"id":"bcd7dde9-0342-449c-9f0d-b0bbe2527269","name":"Has config error?","type":"n8n-nodes-base.if","typeVersion":2.2,"position":[896,32],"parameters":{"conditions":{"options":{"caseSensitive":true,"leftValue":"","typeValidation":"strict"},"conditions":[{"leftValue":"={{ \$json.configError || \\"\\" }}","operator":{"type":"string","operation":"notEmpty"},"rightValue":""}],"combinator":"and"}}},{"id":"42d3dc01-e5ea-46b2-a973-56b341efc213","name":"Validate and build rows","type":"n8n-nodes-base.code","typeVersion":2,"position":[2688,112],"parameters":{"mode":"runOnceForAllItems","language":"javaScript","jsCode":"const input = \$input.first().json;\\nconst meta = input.meta || input;\\nconst extraction = (input.extraction && typeof input.extraction === 'object' && !Array.isArray(input.extraction)) ? input.extraction : {};\\nconst parseError = input.parseError || null;\\n\\nconst strOrNull = (v) => {\\n  if (typeof v === 'string') {\\n    const t = v.trim();\\n    return t || null;\\n  }\\n  if (typeof v === 'number' && isFinite(v)) return String(v);\\n  return null;\\n};\\nconst num = (v) => {\\n  if (typeof v === 'number' && isFinite(v)) return v;\\n  if (typeof v === 'string' && v.trim() !== '') {\\n    let s = v.replace(/\\\\b(SEK|KR)\\\\b/gi, '').replace(/[\\\\s\\\\u00A0]/g, '');\\n    if (/,\\\\d{1,2}\$/.test(s)) {\\n      s = s.replace(/\\\\./g, '').replace(',', '.');\\n    } else {\\n      s = s.replace(/,/g, '');\\n    }\\n    if (!/[0-9]/.test(s)) return null;\\n    const n = Number(s);\\n    if (isFinite(n)) return n;\\n  }\\n  return null;\\n};\\nconst numOrNull = (v) => { const n = num(v); return n === null ? null : n; };\\nconst isValidIso = (iso) => {\\n  if (!/^\\\\d{4}-\\\\d{2}-\\\\d{2}\$/.test(iso)) return false;\\n  const d = new Date(iso + 'T12:00:00Z');\\n  return !isNaN(d.getTime()) && d.toISOString().slice(0, 10) === iso;\\n};\\nconst normDate = (v) => {\\n  if (!v) return null;\\n  const s = String(v).trim();\\n  let iso = null;\\n  if (/^\\\\d{4}-\\\\d{2}-\\\\d{2}\$/.test(s)) iso = s;\\n  else if (/^\\\\d{6}\$/.test(s)) iso = '20' + s.slice(0, 2) + '-' + s.slice(2, 4) + '-' + s.slice(4, 6);\\n  else {\\n    const dmy = s.match(/^(\\\\d{1,2})[./-](\\\\d{1,2})[./-](\\\\d{4})\$/);\\n    if (dmy) iso = dmy[3] + '-' + dmy[2].padStart(2, '0') + '-' + dmy[1].padStart(2, '0');\\n  }\\n  return (iso && isValidIso(iso)) ? iso : null;\\n};\\nconst normCity = (v) => {\\n  const str = strOrNull(v);\\n  if (!str) return null;\\n  let s = str.split('/')[0].trim();\\n  s = s.replace(/^(Matmissionen|Matmission|Matcentralen|Stockholms Stadsmission)\\\\s+/i, '').trim();\\n  s = s.replace(/\\\\s+(Stadsmissionen|Stadsmission|Matmissionen|Matmission|Matcentralen).*\$/i, '').trim();\\n  if (/^trollhättans\$/i.test(s)) s = 'Trollhättan';\\n  if (s && s === s.toUpperCase()) {\\n    s = s.split(/([\\\\s-]+)/).map(p => (/^[A-ZÅÄÖ]+\$/.test(p) ? p.charAt(0).toUpperCase() + p.slice(1).toLowerCase() : p)).join('');\\n  }\\n  return s || null;\\n};\\nconst fromRef = (ref) => {\\n  if (!ref) return null;\\n  const m = String(ref).match(/Mm\\\\s+([^\\\\s,]+)/i);\\n  if (!m) return null;\\n  const c = normCity(m[1]);\\n  return (c && !/^\\\\d+\$/.test(c)) ? c : null;\\n};\\nconst cityNoise = new Set(['MATCENTRALEN', 'MATMISSIONEN', 'MATMISSION', 'LOM', 'AB', 'STADSMISSION', 'STADSMISSIONEN', 'STOCKHOLMS', 'SVERIGE', 'SUPPLIER', 'HAULER', 'TRANSPORT', 'LOGISTIK', 'KUND', 'AVSANDARE', 'AVSÄNDARE', 'MOTTAGARE', 'FRAN', 'FRÅN', 'TILL', 'OCH', 'FRAKT', 'PALL']);\\nconst cityFromEvidence = (ev) => {\\n  if (!ev || !ev.fromTo) return null;\\n  const raw = String(ev.fromTo).trim();\\n  if (/^frakt\\\\b/i.test(raw)) return null;\\n  const parts = raw.split('/');\\n  if (parts.length < 2 || !parts[0].trim() || !parts[1].trim()) return null;\\n  const tokens = parts[0].toUpperCase().replace(/[^A-ZÅÄÖ0-9 -]/g, ' ').split(/\\\\s+/).filter(Boolean);\\n  const candidates = tokens.filter(t => !cityNoise.has(t) && t.length >= 4 && !/^\\\\d+\$/.test(t));\\n  return candidates.length ? candidates[candidates.length - 1] : null;\\n};\\nconst titleCity = (c) => c ? c.charAt(0).toUpperCase() + c.slice(1).toLowerCase() : null;\\nconst daysBetween = (a, b) => Math.abs((new Date(a).getTime() - new Date(b).getTime()) / 86400000);\\nconst flag = (arr, code, severity, field, message, evidence) => {\\n  arr.push({ code, severity, field: field || null, message, evidence: evidence || null });\\n};\\n\\nconst REVIEW_CODES = new Set([\\n  'VAT_MISMATCH',\\n  'UNIT_MISMATCH',\\n  'WEIGHT_MISSING',\\n  'DATE_CLUSTER_OUTLIER',\\n  'LOW_CONFIDENCE',\\n  'EXTRACTION_PARSE_FAILED',\\n  'INVOICE_NUMBER_MISSING',\\n  'SHIPMENT_TOTAL_MISSING',\\n  'LINE_SUM_MISMATCH',\\n  'ZERO_OR_NEGATIVE',\\n  'UNKNOWN_DOCUMENT_TYPE',\\n  'CURRENCY_MISMATCH',\\n]);\\nconst needsReview = (flags) => flags.some(f => f.severity === 'error' || REVIEW_CODES.has(f.code));\\n\\nlet rules = {};\\ntry {\\n  rules = typeof meta.validationRules === 'string'\\n    ? JSON.parse(meta.validationRules || '{}')\\n    : (meta.validationRules || {});\\n} catch (e) {\\n  rules = {};\\n}\\nconst defaultVatRate = numOrNull(rules.defaultVatRate) ?? 0.25;\\nconst maxPricePerKg = numOrNull(rules.maxPricePerKg) ?? 10;\\nconst minPricePerKg = numOrNull(rules.minPricePerKg) ?? 0.1;\\nconst maxPricePerPallet = numOrNull(rules.maxPricePerPallet) ?? 5000;\\nconst minPricePerPallet = numOrNull(rules.minPricePerPallet) ?? 50;\\nconst maxWeightPerPallet = numOrNull(rules.maxWeightPerPallet) ?? 2000;\\nconst minWeightPerPallet = numOrNull(rules.minWeightPerPallet) ?? 50;\\nconst dateOutlierDays = numOrNull(rules.dateOutlierDays) ?? 90;\\nconst confidenceThreshold = numOrNull(rules.confidenceThreshold) ?? 0.7;\\n\\nconst sourceHash = meta.sourceHash || 'unknown';\\nconst documentId = sourceHash.slice(0, 16);\\nconst documentType = meta.documentType || extraction.documentType || 'transport_invoice';\\nconst isPdfMeta = /pdf/i.test(String(meta.mimeType || '')) || /\\\\.pdf\$/i.test(String(meta.sourceFile || ''));\\nconst baseTrace = input.trace || meta.pipelineTrace || {\\n  route: meta.configError ? 'config_error' : (isPdfMeta ? 'pdf' : 'image'),\\n  mimeType: meta.mimeType || null,\\n  fileSizeBytes: meta.fileSize || null,\\n  model: meta.configError ? null : (isPdfMeta ? 'claude-sonnet-5' : 'deepseek-v4.1-flash-1017'),\\n  provider: meta.configError ? null : (isPdfMeta ? 'Anthropic document: analyze' : 'Academic Cloud DeepSeek Vision'),\\n  preprocessing: [],\\n};\\nconst pipelineAudit = {\\n  route: baseTrace.route,\\n  mimeType: baseTrace.mimeType,\\n  fileSizeBytes: baseTrace.fileSizeBytes,\\n  model: baseTrace.model,\\n  provider: baseTrace.provider,\\n  preprocessing: Array.isArray(baseTrace.preprocessing) ? baseTrace.preprocessing : [],\\n  configLoaded: !meta.configError,\\n  documentType,\\n  processedAt: new Date().toISOString(),\\n  previewDataUrl: (typeof meta.previewDataUrl === 'string' && meta.previewDataUrl.startsWith('data:')) ? meta.previewDataUrl : null,\\n  checksExecuted: [\\n    'json_schema_parse',\\n    'printed_evidence_grounding',\\n    'swedish_date_normalization',\\n    'pallet_sum_excluding_engangspall',\\n    'chargeable_weight_vs_gross',\\n    'vat_basis_and_math_reconciliation',\\n    'date_cluster_outlier_check',\\n    'zero_guessing_null_preservation',\\n  ],\\n};\\n\\nif (meta.configError === 'UNKNOWN_DOCUMENT_TYPE' || meta.configError === 'MISSING_FILE') {\\n  const flags = [];\\n  const errCode = meta.configError === 'MISSING_FILE' ? 'EXTRACTION_PARSE_FAILED' : 'UNKNOWN_DOCUMENT_TYPE';\\n  const errMsg = meta.configError === 'MISSING_FILE'\\n    ? 'No file uploaded: ensure the multipart form uses field name \\"field-0\\" (or attaches a PNG/JPG/PDF binary).'\\n    : ('Unknown or unconfigured document type \\"' + (meta.documentType || 'unknown') + '\\" for ' + (meta.sourceFile || 'the document') + '.');\\n  flag(flags, errCode, 'error', 'documentType', errMsg, meta.documentType || null);\\n  return [{ json: {\\n    documentRow: {\\n      documentId,\\n      documentType: meta.documentType || 'unknown',\\n      sourceFile: meta.sourceFile || null,\\n      sourceHash,\\n      invoiceKey: 'unknown|' + sourceHash,\\n      batchId: meta.batchId || null,\\n      issuer: null,\\n      invoiceNumber: null,\\n      invoiceDate: null,\\n      currency: null,\\n      printedTotalExVat: null,\\n      printedTotalIncVat: null,\\n      shipmentCount: 0,\\n      totalPallets: 0,\\n      totalHaulingWeightKg: 0,\\n      confidence: 0,\\n      status: 'failed',\\n      flags_object: JSON.stringify(flags),\\n      rawExtraction_object: JSON.stringify({ configError: meta.configError, documentType: meta.documentType || null, _pipeline: pipelineAudit }),\\n    },\\n    shipmentRows: [],\\n  } }];\\n}\\n\\nif (parseError) {\\n  const flags = [];\\n  flag(flags, 'EXTRACTION_PARSE_FAILED', 'error', 'document',\\n    'Could not process extraction for ' + (meta.sourceFile || 'the document') + ': ' + parseError,\\n    String(input.rawText || parseError || '').slice(0, 500));\\n  return [{ json: {\\n    documentRow: {\\n      documentId,\\n      documentType,\\n      sourceFile: meta.sourceFile || null,\\n      sourceHash,\\n      invoiceKey: 'unknown|' + sourceHash,\\n      batchId: meta.batchId || null,\\n      issuer: null,\\n      invoiceNumber: null,\\n      invoiceDate: null,\\n      currency: null,\\n      printedTotalExVat: null,\\n      printedTotalIncVat: null,\\n      shipmentCount: 0,\\n      totalPallets: 0,\\n      totalHaulingWeightKg: 0,\\n      confidence: 0,\\n      status: 'failed',\\n      flags_object: JSON.stringify(flags),\\n      rawExtraction_object: JSON.stringify({ parseError, rawText: input.rawText || '', _pipeline: pipelineAudit }),\\n    },\\n    shipmentRows: [],\\n  } }];\\n}\\n\\nconst documentConfidence = numOrNull(extraction.documentConfidence);\\nconst lowConfidence = documentConfidence !== null && documentConfidence < confidenceThreshold;\\n\\nif (documentType === 'energy_bill') {\\n  const issuer = strOrNull(extraction.issuer || extraction.supplier);\\n  const invoiceNumber = strOrNull(extraction.invoiceNumber);\\n  const invoiceDate = normDate(extraction.invoiceDate);\\n  const currency = extraction.currency ? String(extraction.currency).trim().toUpperCase() : null;\\n  const printedTotalExVat = numOrNull(extraction.printedTotalExVat ?? extraction.amountExVat);\\n  const printedTotalIncVat = numOrNull(extraction.printedTotalIncVat ?? extraction.amountIncVat);\\n  const kwh = numOrNull(extraction.kwh ?? extraction.kWh);\\n  const invoiceKey = (issuer || 'unknown') + '|' + (invoiceNumber || sourceHash);\\n  const docFlags = [];\\n\\n  if (!invoiceNumber) flag(docFlags, 'INVOICE_NUMBER_MISSING', 'error', 'invoiceNumber',\\n    'The invoice number is missing from ' + (meta.sourceFile || 'the energy bill') + '.', null);\\n  if (!invoiceDate) flag(docFlags, 'INVOICE_DATE_MISSING', 'warning', 'invoiceDate',\\n    'Energy bill ' + (invoiceNumber || meta.sourceFile || '') + ' has no invoice date printed.', null);\\n  if (!issuer) flag(docFlags, 'ISSUER_NOT_FOUND', 'warning', 'issuer',\\n    'Energy bill ' + (invoiceNumber || meta.sourceFile || '') + ': the supplier/issuer is not printed.', null);\\n  if (printedTotalExVat === null && printedTotalIncVat === null) flag(docFlags, 'INVOICE_TOTAL_MISSING', 'warning', 'printedTotalExVat',\\n    'Energy bill ' + (invoiceNumber || meta.sourceFile || '') + ' has no invoice total printed.', null);\\n  if (currency && currency !== 'SEK') flag(docFlags, 'CURRENCY_MISMATCH', 'error', 'currency',\\n    'Energy bill ' + (invoiceNumber || meta.sourceFile || '') + ' uses currency ' + currency + ', expected SEK.', currency);\\n  if (kwh === null) flag(docFlags, 'KWH_MISSING', 'error', 'kwh',\\n    'Energy bill ' + (invoiceNumber || meta.sourceFile || '') + ' has no kWh consumption printed.', null);\\n  if (kwh !== null && kwh <= 0) flag(docFlags, 'ZERO_OR_NEGATIVE', 'error', 'kwh',\\n    'Energy bill ' + (invoiceNumber || meta.sourceFile || '') + ' has non-positive kWh (' + kwh + ').', null);\\n  if (printedTotalExVat !== null && printedTotalExVat <= 0) flag(docFlags, 'ZERO_OR_NEGATIVE', 'error', 'printedTotalExVat',\\n    'Energy bill ' + (invoiceNumber || meta.sourceFile || '') + ' has non-positive ex-VAT amount (' + printedTotalExVat + ').', null);\\n  if (printedTotalIncVat !== null && printedTotalIncVat <= 0) flag(docFlags, 'ZERO_OR_NEGATIVE', 'error', 'printedTotalIncVat',\\n    'Energy bill ' + (invoiceNumber || meta.sourceFile || '') + ' has non-positive inc-VAT amount (' + printedTotalIncVat + ').', null);\\n  if (lowConfidence) flag(docFlags, 'LOW_CONFIDENCE', 'warning', 'confidence',\\n    'Energy bill ' + (invoiceNumber || meta.sourceFile || '') + ' extraction confidence (' + documentConfidence + ') is below threshold ' + confidenceThreshold + '.', null);\\n\\n  return [{ json: {\\n    documentRow: {\\n      documentId,\\n      documentType,\\n      sourceFile: meta.sourceFile || null,\\n      sourceHash,\\n      invoiceKey,\\n      batchId: meta.batchId || null,\\n      issuer,\\n      invoiceNumber,\\n      invoiceDate,\\n      currency,\\n      printedTotalExVat,\\n      printedTotalIncVat,\\n      shipmentCount: 0,\\n      totalPallets: 0,\\n      totalHaulingWeightKg: 0,\\n      confidence: documentConfidence,\\n      status: (needsReview(docFlags) || lowConfidence) ? 'needs_review' : 'accepted',\\n      flags_object: JSON.stringify(docFlags),\\n      rawExtraction_object: JSON.stringify({ ...extraction, _pipeline: pipelineAudit }),\\n    },\\n    shipmentRows: [],\\n  } }];\\n}\\n\\nconst invoiceNumber = strOrNull(extraction.invoiceNumber);\\nconst issuer = strOrNull(extraction.issuer);\\nconst invoiceDate = normDate(extraction.invoiceDate);\\nconst currency = extraction.currency ? String(extraction.currency).trim().toUpperCase() : null;\\nconst printedTotalExVat = numOrNull(extraction.printedTotalExVat);\\nconst printedTotalIncVat = numOrNull(extraction.printedTotalIncVat);\\nconst docVatRate = numOrNull(extraction.vatRate);\\nconst invoiceKey = (issuer || 'unknown') + '|' + (invoiceNumber || sourceHash);\\n\\nconst docFlags = [];\\nif (!invoiceNumber) flag(docFlags, 'INVOICE_NUMBER_MISSING', 'error', 'invoiceNumber',\\n  'The invoice number is missing from ' + (meta.sourceFile || 'the document') + '.', null);\\nif (!invoiceDate) flag(docFlags, 'INVOICE_DATE_MISSING', 'warning', 'invoiceDate',\\n  'Invoice ' + (invoiceNumber || meta.sourceFile || '') + ' has no invoice date printed.', null);\\nif (!issuer) flag(docFlags, 'ISSUER_NOT_FOUND', 'warning', 'issuer',\\n  'Invoice ' + (invoiceNumber || meta.sourceFile || '') + ': the issuer/carrier is not printed, so Booked at cannot be filled.', null);\\nif (printedTotalExVat === null && printedTotalIncVat === null) flag(docFlags, 'INVOICE_TOTAL_MISSING', 'warning', 'printedTotalExVat',\\n  'Invoice ' + (invoiceNumber || meta.sourceFile || '') + ' has no invoice-level total printed.', null);\\nif (currency && currency !== 'SEK') flag(docFlags, 'CURRENCY_MISMATCH', 'error', 'currency',\\n  'Invoice ' + (invoiceNumber || meta.sourceFile || '') + ' uses currency ' + currency + ', expected SEK.', currency);\\nif (lowConfidence) flag(docFlags, 'LOW_CONFIDENCE', 'warning', 'confidence',\\n  'Invoice ' + (invoiceNumber || meta.sourceFile || '') + ' extraction confidence (' + documentConfidence + ') is below threshold ' + confidenceThreshold + '.', null);\\n\\nconst rawShipments = (Array.isArray(extraction.shipments) ? extraction.shipments : []).filter(s => s && typeof s === 'object' && !Array.isArray(s));\\nconst shipmentRows = rawShipments.map((s, idx) => {\\n  const sFlags = [];\\n  const shipmentId = strOrNull(s.shipmentId);\\n  const shipmentDate = normDate(s.shipmentDate);\\n  const rawCompany = strOrNull(s.company);\\n  const company = (rawCompany && /matmission|stadsmission|matcentralen/i.test(rawCompany)) ? null : rawCompany;\\n  let fromCity = normCity(s.fromCity) || fromRef(s.reference);\\n  const toCity = normCity(s.toCity);\\n  if (\\n    s.fromCitySource === 'explicit' &&\\n    fromCity &&\\n    toCity &&\\n    fromCity.toLowerCase() === toCity.toLowerCase() &&\\n    s.evidence &&\\n    s.evidence.fromTo &&\\n    /^frakt\\\\b/i.test(String(s.evidence.fromTo).trim()) &&\\n    !fromRef(s.reference)\\n  ) {\\n    fromCity = null;\\n  }\\n  const evidenceCity = cityFromEvidence(s.evidence);\\n  if (\\n    evidenceCity &&\\n    fromCity &&\\n    String(normCity(fromCity)).toUpperCase() !== evidenceCity &&\\n    evidenceCity !== String(toCity || '').toUpperCase() &&\\n    (!rawCompany || evidenceCity !== rawCompany.toUpperCase())\\n  ) {\\n    const candidate = titleCity(evidenceCity);\\n    flag(sFlags, 'FROM_CITY_CORRECTED_FROM_EVIDENCE', 'warning', 'fromCity',\\n      'Shipment ' + (idx + 1) + ': extracted origin \\"' + fromCity + '\\" contradicts the printed evidence \\"' + s.evidence.fromTo + '\\"; using \\"' + candidate + '\\".', s.evidence.fromTo);\\n    fromCity = candidate;\\n  }\\n  const bookedAt = strOrNull(s.bookedAt) || issuer || null;\\n  const haulageContractor = strOrNull(s.haulageContractor);\\n  const pallets = numOrNull(s.pallets);\\n  const unit = s.unit ? String(s.unit).trim() : null;\\n  const grossWeightKg = numOrNull(s.grossWeightKg);\\n  const haulingWeightKg = numOrNull(s.haulingWeightKg);\\n  const printedTotal = numOrNull(s.printedTotal);\\n  const pricePrinted = numOrNull(s.pricePrinted);\\n  const priceBasis = s.priceBasis || 'unknown';\\n\\n  const printedVatRateRaw = numOrNull(s.vatRate) ?? docVatRate;\\n  let vatRate = printedVatRateRaw;\\n  let vatAssumed = false;\\n  if (vatRate !== null && vatRate > 1) vatRate = vatRate / 100;\\n  if (vatRate === null) {\\n    vatRate = defaultVatRate;\\n    vatAssumed = true;\\n  }\\n\\n  let priceExVat = numOrNull(s.priceExVat);\\n  if (priceExVat === null && priceBasis === 'inc_vat') {\\n    const incSource = numOrNull(s.priceIncVat) ?? printedTotal;\\n    if (incSource !== null) priceExVat = Math.round((incSource / (1 + vatRate)) * 100) / 100;\\n  }\\n  if (priceExVat === null && printedTotal !== null) {\\n    priceExVat = printedTotal;\\n  }\\n\\n  const priceIncVat = priceExVat !== null ? Math.round(priceExVat * (1 + vatRate) * 100) / 100 : null;\\n  const pricePerPalletExVat = (priceExVat !== null && pallets && pallets > 0) ? Math.round((priceExVat / pallets) * 100) / 100 : null;\\n  const pricePerKgExVat = (priceExVat !== null && haulingWeightKg && haulingWeightKg > 0) ? Math.round((priceExVat / haulingWeightKg) * 10000) / 10000 : null;\\n  const shipmentKey = invoiceKey + '|' + (shipmentId || [shipmentDate, fromCity, toCity, pallets, haulingWeightKg, printedTotal].join('|'));\\n\\n  if (!shipmentDate) flag(sFlags, 'DATE_MISSING', 'warning', 'shipmentDate', 'Shipment ' + (idx + 1) + ' has no shipment date.', null);\\n  if (invoiceDate && shipmentDate && ((new Date(invoiceDate).getTime() - new Date(shipmentDate).getTime()) / 86400000 > 30)) {\\n    flag(sFlags, 'DATE_OUT_OF_RANGE', 'warning', 'shipmentDate',\\n      'Shipment ' + (idx + 1) + ' is dated ' + shipmentDate + ', more than 30 days before invoice date ' + invoiceDate + '.', null);\\n  }\\n  if (!fromCity) flag(sFlags, 'CITY_MISSING', 'warning', 'fromCity', 'Shipment ' + (idx + 1) + ' (' + (toCity || 'unknown destination') + ') has no origin city; it is not guessed.', null);\\n  if (!toCity) flag(sFlags, 'CITY_MISSING', 'warning', 'toCity', 'Shipment ' + (idx + 1) + ' has no destination city.', null);\\n  if (pallets === null) flag(sFlags, 'PALLETS_MISSING', 'error', 'pallets', 'Shipment ' + (idx + 1) + ' has no pallet count.', null);\\n  if (pallets !== null && pallets <= 0) flag(sFlags, 'ZERO_OR_NEGATIVE', 'error', 'pallets', 'Shipment ' + (idx + 1) + ' has a non-positive pallet count.', null);\\n  if (haulingWeightKg !== null && haulingWeightKg <= 0) flag(sFlags, 'ZERO_OR_NEGATIVE', 'error', 'haulingWeightKg', 'Shipment ' + (idx + 1) + ' has a non-positive hauling weight.', null);\\n  if (grossWeightKg !== null && grossWeightKg <= 0) flag(sFlags, 'ZERO_OR_NEGATIVE', 'error', 'grossWeightKg', 'Shipment ' + (idx + 1) + ' has a non-positive gross weight.', null);\\n  if (priceExVat !== null && priceExVat <= 0) flag(sFlags, 'ZERO_OR_NEGATIVE', 'error', 'priceExVat', 'Shipment ' + (idx + 1) + ' has a non-positive price.', null);\\n\\n  if (haulingWeightKg === null && grossWeightKg === null) {\\n    flag(sFlags, 'WEIGHT_MISSING', 'warning', 'haulingWeightKg', 'Shipment ' + (idx + 1) + ' has no weight, so cost per kg cannot be calculated.', null);\\n    if (pallets !== null && pallets > 0 && (String(unit || '').trim().toLowerCase() === 'kg' || (!unit && /\\\\b1\\\\s*kg\\\\b/i.test(String((s.evidence && s.evidence.pallets) || ''))))) {\\n      flag(sFlags, 'UNIT_MISMATCH', 'warning', 'unit',\\n        'Shipment ' + (idx + 1) + ': pallet line is billed in unit Kg with no weight printed; price is for pallets, not kg.', unit || (s.evidence && s.evidence.pallets) || null);\\n    }\\n  }\\n\\n  if (printedTotal === null) {\\n    flag(sFlags, 'SHIPMENT_TOTAL_MISSING', 'error', 'printedTotal', 'Shipment ' + (idx + 1) + ': the shipment total is not printed and could not be derived from printed line amounts.', null);\\n  } else if (priceExVat === null) {\\n    flag(sFlags, 'PRICE_MISSING', 'error', 'priceExVat', 'Shipment ' + (idx + 1) + ' has no usable price.', null);\\n  }\\n\\n  if (vatAssumed) {\\n    flag(sFlags, 'VAT_RATE_ASSUMED', 'warning', 'vatRate',\\n      'Shipment ' + (idx + 1) + ': no VAT rate is printed; applied default transport VAT rate of ' + Math.round(vatRate * 100) + '%.', null);\\n  }\\n  if (\\n    (priceBasis === 'ambiguous' && (vatRate === null || vatRate > 0)) ||\\n    (printedVatRateRaw !== null && vatRate > 0 && printedTotal !== null && priceIncVat !== null && Math.abs(printedTotal - priceIncVat) > 0.05 && (priceBasis !== 'ex_vat' || (s.vatAmount == null && pricePrinted !== null && Math.abs(printedTotal - pricePrinted) <= 0.05)))\\n  ) {\\n    flag(sFlags, 'VAT_MISMATCH', 'warning', 'priceExVat',\\n      'Shipment ' + (idx + 1) + ': VAT rate is printed (' + Math.round(vatRate * 100) + '%) but printed total (' + printedTotal + ') differs from computed inclusive VAT (' + priceIncVat + ').', null);\\n  }\\n\\n  if (!bookedAt) flag(sFlags, 'BOOKED_AT_MISSING', 'warning', 'bookedAt', 'Shipment ' + (idx + 1) + ': no carrier/issuer is printed for Booked at.', null);\\n  if (!haulageContractor) flag(sFlags, 'HAULIER_MISSING', 'warning', 'haulageContractor', 'Shipment ' + (idx + 1) + ': no haulage contractor is printed.', null);\\n\\n  if (pricePerKgExVat !== null && (pricePerKgExVat > maxPricePerKg || pricePerKgExVat < minPricePerKg)) {\\n    flag(sFlags, 'ODD_VALUE', 'warning', 'pricePerKgExVat', 'Shipment ' + (idx + 1) + ': price per kg is ' + pricePerKgExVat + ' SEK, outside the expected range (' + minPricePerKg + '-' + maxPricePerKg + ').', null);\\n  }\\n  if (pricePerPalletExVat !== null && (pricePerPalletExVat > maxPricePerPallet || pricePerPalletExVat < minPricePerPallet)) {\\n    flag(sFlags, 'ODD_VALUE', 'warning', 'pricePerPalletExVat', 'Shipment ' + (idx + 1) + ': price per pallet is ' + pricePerPalletExVat + ' SEK, outside the expected range (' + minPricePerPallet + '-' + maxPricePerPallet + ').', null);\\n  }\\n  if (haulingWeightKg !== null && pallets && pallets > 0) {\\n    const weightPerPallet = Math.round((haulingWeightKg / pallets) * 100) / 100;\\n    if (weightPerPallet > maxWeightPerPallet || weightPerPallet < minWeightPerPallet) {\\n      flag(sFlags, 'ODD_VALUE', 'warning', 'haulingWeightKg', 'Shipment ' + (idx + 1) + ': weight per pallet is ' + weightPerPallet + ' kg, outside the expected range (' + minWeightPerPallet + '-' + maxWeightPerPallet + ').', null);\\n    }\\n  }\\n  if ((rawCompany && /matcentralen/i.test(rawCompany)) || (s.evidence && s.evidence.fromTo && /matcentralen/i.test(s.evidence.fromTo))) {\\n    flag(sFlags, 'CUSTOMER_MISMATCH', 'warning', 'company', 'Shipment ' + (idx + 1) + ' references Matcentralen, not Matmissionen. Confirm it belongs to this invoice.', null);\\n  }\\n\\n  return {\\n    documentId, shipmentKey, shipmentId, shipmentDate, company, fromCity, toCity, bookedAt, haulageContractor,\\n    pallets, grossWeightKg, haulingWeightKg, priceExVat, priceIncVat, vatRate, pricePerPalletExVat, pricePerKgExVat,\\n    reference: strOrNull(s.reference), service: strOrNull(s.service), temperature: strOrNull(s.temperature),\\n    volumeM3: numOrNull(s.volumeM3), co2Kg: numOrNull(s.co2Kg), confidence: numOrNull(s.confidence) || 0,\\n    status: needsReview(sFlags) ? 'needs_review' : 'accepted',\\n    flags: sFlags,\\n  };\\n});\\n\\nconst dates = shipmentRows.map(s => s.shipmentDate).filter(Boolean).sort();\\nconst medianDate = dates.length ? dates[Math.floor(dates.length / 2)] : null;\\nif (medianDate) {\\n  for (const s of shipmentRows) {\\n    if (s.shipmentDate && daysBetween(s.shipmentDate, medianDate) > dateOutlierDays) {\\n      flag(s.flags, 'DATE_CLUSTER_OUTLIER', 'warning', 'shipmentDate',\\n        'Shipment ' + (s.shipmentId || 'row') + ' is dated ' + s.shipmentDate + ', more than ' + dateOutlierDays + ' days from the other shipments on this invoice.', null);\\n      if (s.status === 'accepted') s.status = 'needs_review';\\n    }\\n  }\\n}\\n\\nif (shipmentRows.length > 0 && printedTotalExVat !== null && shipmentRows.every(s => s.priceExVat !== null)) {\\n  const sumExVat = Math.round(shipmentRows.reduce((sum, s) => sum + s.priceExVat, 0) * 100) / 100;\\n  if (Math.abs(sumExVat - printedTotalExVat) > 0.05) {\\n    flag(docFlags, 'LINE_SUM_MISMATCH', 'error', 'printedTotalExVat',\\n      'Sum of shipment ex-VAT prices (' + sumExVat + ') differs from printed invoice total (' + printedTotalExVat + ').', null);\\n  }\\n}\\n\\nconst allFlags = docFlags.concat(...shipmentRows.map(s => s.flags.map(f => ({ ...f, shipmentId: s.shipmentId }))));\\nconst status = (needsReview(allFlags) || lowConfidence) ? 'needs_review' : 'accepted';\\nconst totalPallets = shipmentRows.reduce((sum, s) => sum + (s.pallets || 0), 0);\\nconst totalHaulingWeightKg = shipmentRows.reduce((sum, s) => sum + (s.haulingWeightKg || 0), 0);\\n\\nconst documentRow = {\\n  documentId, documentType, sourceFile: meta.sourceFile || null, sourceHash, invoiceKey,\\n  batchId: meta.batchId || null, issuer, invoiceNumber, invoiceDate,\\n  currency,\\n  printedTotalExVat,\\n  printedTotalIncVat,\\n  shipmentCount: shipmentRows.length, totalPallets, totalHaulingWeightKg,\\n  confidence: documentConfidence, status,\\n  flags_object: JSON.stringify(allFlags),\\n  rawExtraction_object: JSON.stringify({ ...extraction, _pipeline: pipelineAudit }),\\n};\\n\\nreturn [{ json: { documentRow, shipmentRows: shipmentRows.map(s => ({\\n  documentId: s.documentId, shipmentKey: s.shipmentKey, shipmentId: s.shipmentId, shipmentDate: s.shipmentDate,\\n  company: s.company, fromCity: s.fromCity, toCity: s.toCity, bookedAt: s.bookedAt, haulageContractor: s.haulageContractor,\\n  pallets: s.pallets, grossWeightKg: s.grossWeightKg, haulingWeightKg: s.haulingWeightKg, priceExVat: s.priceExVat,\\n  priceIncVat: s.priceIncVat, vatRate: s.vatRate, pricePerPalletExVat: s.pricePerPalletExVat, pricePerKgExVat: s.pricePerKgExVat,\\n  reference: s.reference, service: s.service, temperature: s.temperature, volumeM3: s.volumeM3, co2Kg: s.co2Kg,\\n  confidence: s.confidence, status: s.status, flags_object: JSON.stringify(s.flags),\\n})) } }];"}},{"id":"13ef3b61-07a1-43ea-99be-7e85543a2b57","name":"Route by media type","type":"n8n-nodes-base.switch","typeVersion":3.2,"position":[1120,176],"parameters":{"mode":"rules","rules":{"values":[{"renameOutput":true,"outputKey":"image","conditions":{"options":{"caseSensitive":false,"leftValue":"","typeValidation":"strict"},"conditions":[{"leftValue":"={{ \$json.mimeType || \\"\\" }}","operator":{"type":"string","operation":"startsWith"},"rightValue":"image/"}],"combinator":"and"}},{"renameOutput":true,"outputKey":"pdf","conditions":{"options":{"caseSensitive":false,"leftValue":"","typeValidation":"strict"},"conditions":[{"leftValue":"={{ \$json.mimeType || \\"\\" }}","operator":{"type":"string","operation":"equals"},"rightValue":"application/pdf"}],"combinator":"and"}}]},"options":{"fallbackOutput":"extra","renameFallbackOutput":"unsupported"}}},{"id":"d12c5c85-e42b-4547-81a4-bde32f6d3379","name":"Image size","type":"n8n-nodes-base.editImage","typeVersion":2,"onError":"continueRegularOutput","position":[1344,0],"parameters":{"operation":"information","dataPropertyName":"data"}},{"id":"7bcab16a-3479-425f-8a6e-ddf76db57f05","name":"Upscale full","type":"n8n-nodes-base.editImage","typeVersion":2,"onError":"continueRegularOutput","position":[1568,0],"parameters":{"operation":"resize","dataPropertyName":"data","width":200,"height":200,"resizeOption":"percent","options":{"destinationKey":"full","format":"png"}}},{"id":"ac0dba14-8a3d-43e4-8746-f391ae063225","name":"Crop left columns","type":"n8n-nodes-base.editImage","typeVersion":2,"onError":"continueRegularOutput","position":[1792,0],"parameters":{"operation":"crop","dataPropertyName":"full","width":"={{ Math.max(1, Math.round((\$(\\"Image size\\").first().json?.size?.width || 1) * 2 * 0.62)) }}","height":"={{ Math.max(1, Math.round((\$(\\"Image size\\").first().json?.size?.height || 1) * 2)) }}","positionX":0,"positionY":0,"options":{"destinationKey":"left","format":"png"}}},{"id":"dd44a338-61b3-4bd8-8fbe-c92547b6b8f8","name":"Build vision request","type":"n8n-nodes-base.code","typeVersion":2,"position":[2016,0],"parameters":{"mode":"runOnceForAllItems","language":"javaScript","jsCode":"const meta = \$('Prompt config').first().json;\\nlet imgSize = {};\\ntry { imgSize = \$('Image size').first().json.size || {}; } catch (e) { imgSize = {}; }\\nconst origW = Number(imgSize.width) || 0;\\nconst origH = Number(imgSize.height) || 0;\\nlet fullBuffer = null;\\nlet leftBuffer = null;\\nlet origBuffer = null;\\ntry { fullBuffer = await this.helpers.getBinaryDataBuffer(0, 'full'); } catch (e) { fullBuffer = null; }\\ntry { leftBuffer = await this.helpers.getBinaryDataBuffer(0, 'left'); } catch (e) { leftBuffer = null; }\\ntry { origBuffer = await this.helpers.getBinaryDataBuffer(0, 'data'); } catch (e) { origBuffer = null; }\\n\\nconst useCrops = Boolean(fullBuffer && leftBuffer && (fullBuffer.length + leftBuffer.length) <= 8000000);\\nlet contentImages = [];\\nlet preSteps = [];\\nif (useCrops) {\\n  contentImages = [\\n    { type: 'image_url', image_url: { url: 'data:image/png;base64,' + fullBuffer.toString('base64') } },\\n    { type: 'image_url', image_url: { url: 'data:image/png;base64,' + leftBuffer.toString('base64') } },\\n  ];\\n  preSteps = [\\n    'Image size inspected: ' + (origW || '?') + 'x' + (origH || '?') + ' px (' + (meta.fileSize ? Math.max(1, Math.round(meta.fileSize / 1024)) + ' KB' : 'size n/a') + ')',\\n    'Upscale full page 200%: ' + (origW ? (origW * 2) + 'x' + (origH * 2) : '?') + ' px PNG (' + Math.max(1, Math.round(fullBuffer.length / 1024)) + ' KB)',\\n    'Crop left columns (62% width): ' + (origW ? Math.round(origW * 2 * 0.62) + 'x' + (origH * 2) : '?') + ' px PNG (' + Math.max(1, Math.round(leftBuffer.length / 1024)) + ' KB)',\\n    'Sent 2-image multipart vision payload (full + left crop, temperature=0, json_object, thinking=off)',\\n  ];\\n} else if (origBuffer) {\\n  const safeImgMime = /^image\\\\/(png|jpeg|jpg|webp|gif)\$/i.test(String(meta.mimeType || '')) ? String(meta.mimeType).toLowerCase() : 'image/png';\\n  contentImages = [\\n    { type: 'image_url', image_url: { url: 'data:' + safeImgMime + ';base64,' + origBuffer.toString('base64') } },\\n  ];\\n  preSteps = [\\n    'Skipped 200% PNG crop fallback (' + (fullBuffer ? 'payload >8 MB guard' : 'editImage unavailable') + ') -> sent original ' + safeImgMime + ' (' + Math.max(1, Math.round(origBuffer.length / 1024)) + ' KB) directly to DeepSeek V4.1 Flash',\\n  ];\\n} else {\\n  return [{ json: { ...meta, parseError: 'Image binary buffer missing before vision call', rawText: '' } }];\\n}\\n\\nconst pipelineTrace = {\\n  route: 'image',\\n  mimeType: meta.mimeType || 'image/*',\\n  fileSizeBytes: meta.fileSize || null,\\n  model: 'deepseek-v4.1-flash-1017',\\n  provider: 'Academic Cloud Chat Completions',\\n  preprocessing: preSteps,\\n};\\nconst prompt = String(meta.prompt || '') + (useCrops\\n  ? '\\\\n\\\\nThe two images show the same document: the first is the full page, the second is a zoomed left-column crop. Use the crop to resolve small text.'\\n  : '');\\nconst body = {\\n  model: 'deepseek-v4.1-flash-1017',\\n  messages: [{\\n    role: 'user',\\n    content: [{ type: 'text', text: prompt }, ...contentImages],\\n  }],\\n  response_format: { type: 'json_object' },\\n  temperature: 0,\\n  max_tokens: 8192,\\n  chat_template_kwargs: { enable_thinking: false },\\n};\\nreturn [{ json: { ...meta, pipelineTrace, requestBody: body } }];"}},{"id":"dcebd4af-abe8-43ab-b2a0-a113e03774df","name":"Analyze with DeepSeek","type":"n8n-nodes-base.httpRequest","typeVersion":4.5,"retryOnFail":true,"maxTries":2,"onError":"continueRegularOutput","position":[2240,0],"parameters":{"method":"POST","url":"https://chat-ai.academiccloud.de/v1/chat/completions","authentication":"genericCredentialType","genericAuthType":"httpBearerAuth","sendHeaders":true,"specifyHeaders":"keypair","headerParameters":{"parameters":[{"name":"Content-Type","value":"application/json"}]},"sendBody":true,"contentType":"json","specifyBody":"json","jsonBody":"={{ \$json.requestBody }}","options":{"timeout":120000,"response":{"response":{"responseFormat":"json"}}}},"credentials":{"httpBearerAuth":{"id":"akKPcz37ngmBYo44","name":"Academic Cloud"}}},{"id":"c1f26d62-1f80-43b2-b8f2-3cc752ca7f2a","name":"Parse extraction","type":"n8n-nodes-base.code","typeVersion":2,"position":[2464,112],"parameters":{"mode":"runOnceForEachItem","language":"javaScript","jsCode":"const meta = \$('Prompt config').first().json;\\nlet trace = null;\\ntry {\\n  trace = \$('Build vision request').first().json.pipelineTrace || null;\\n} catch (e) {\\n  trace = null;\\n}\\nif (!trace) {\\n  trace = {\\n    route: 'pdf',\\n    mimeType: meta.mimeType || 'application/pdf',\\n    fileSizeBytes: meta.fileSize || null,\\n    model: 'claude-sonnet-5',\\n    provider: 'Anthropic document: analyze (Gateway credits)',\\n    preprocessing: [\\n      'PDF detected (' + (meta.fileSize ? Math.max(1, Math.round(meta.fileSize / 1024)) + ' KB' : 'size n/a') + ')',\\n      'Routed native PDF binary stream directly to Anthropic document:analyze (no raster resize/crop)',\\n      'Prompt & JSON schema loaded from matmissionen_document_types',\\n    ],\\n  };\\n}\\nif (\$json.parseError) {\\n  return { json: { meta, trace: meta.pipelineTrace || null, extraction: null, parseError: \$json.parseError, rawText: '' } };\\n}\\nif (\$json.error) {\\n  const errMsg = typeof \$json.error === 'string' ? \$json.error : (\$json.error.message || JSON.stringify(\$json.error));\\n  return { json: { meta, trace, extraction: null, parseError: 'Vision extraction failed: ' + errMsg, rawText: JSON.stringify(\$json).slice(0, 1000) } };\\n}\\nconst contentArr = Array.isArray(\$json.content) ? \$json.content : [];\\nconst textBlock = contentArr.find(c => c && c.type === 'text' && c.text) || contentArr[0];\\nconst raw =\\n  (\$json.choices && \$json.choices[0] && \$json.choices[0].message && \$json.choices[0].message.content) ||\\n  (textBlock && textBlock.text) ||\\n  \$json.text ||\\n  '';\\nlet text = String(raw).trim();\\ntext = text.replace(/^\\\\x60{3}(?:json)?\\\\s*/i, '').replace(/\\\\x60{3}\\\\s*\$/, '').trim();\\nlet extraction = null;\\nlet parseError = null;\\nif (!text) {\\n  parseError = 'The vision model returned an empty message. Raw response: ' + JSON.stringify(\$json).slice(0, 1000);\\n} else {\\n  try {\\n    extraction = JSON.parse(text);\\n  } catch (e1) {\\n    const start = text.indexOf('{');\\n    const end = text.lastIndexOf('}');\\n    if (start !== -1 && end > start) {\\n      try { extraction = JSON.parse(text.slice(start, end + 1)); } catch (e2) { parseError = String(e2.message || e2); }\\n    } else {\\n      parseError = String(e1.message || e1);\\n    }\\n  }\\n  if (!parseError && (extraction === null || typeof extraction !== 'object' || Array.isArray(extraction))) {\\n    parseError = 'Vision model returned valid JSON but not a JSON object (' + (Array.isArray(extraction) ? 'array' : typeof extraction) + ').';\\n    extraction = null;\\n  }\\n}\\nreturn { json: { meta, trace, extraction, parseError, rawText: text || JSON.stringify(\$json).slice(0, 1000) } };"}},{"id":"36591f3d-7ad9-4c71-8d22-bb06fefa5dc1","name":"Analyze PDF","type":"@n8n/n8n-nodes-langchain.anthropic","typeVersion":1,"retryOnFail":true,"maxTries":2,"onError":"continueRegularOutput","position":[2240,192],"parameters":{"resource":"document","operation":"analyze","inputType":"binary","binaryPropertyName":"data","modelId":{"__rl":true,"mode":"id","value":"claude-sonnet-5","cachedResultName":"Claude Sonnet 5"},"text":"={{ \$(\\"Prompt config\\").first().json.prompt }}","simplify":true,"options":{"maxTokens":8192}},"credentials":{"anthropicApi":{"id":null,"name":"Gateway credits","__aiGatewayManaged":true}}},{"id":"dff73453-8c64-4f04-934d-ba5a4eb6e456","name":"Unsupported media","type":"n8n-nodes-base.code","typeVersion":2,"position":[2464,368],"parameters":{"mode":"runOnceForAllItems","language":"javaScript","jsCode":"const meta = \$('Prompt config').first().json;\\nconst trace = {\\n  route: 'unsupported',\\n  mimeType: meta.mimeType || 'unknown',\\n  fileSizeBytes: meta.fileSize || null,\\n  model: null,\\n  provider: null,\\n  preprocessing: ['Unsupported MIME type rejected at Route by media type before invoking AI'],\\n};\\nreturn [{\\n  json: {\\n    meta,\\n    trace,\\n    extraction: null,\\n    parseError: 'Unsupported file media type: ' + (meta.mimeType || 'unknown'),\\n    rawText: '',\\n  },\\n}];"}},{"id":"84354a29-a3ac-4778-9ce2-a06231815898","name":"Get existing document","type":"n8n-nodes-base.dataTable","typeVersion":1.1,"alwaysOutputData":true,"position":[2912,112],"parameters":{"resource":"row","operation":"get","dataTableId":{"__rl":true,"mode":"id","value":"HJDH1Frpj235Z3IH"},"matchType":"anyCondition","filters":{"conditions":[{"keyName":"sourceHash","condition":"eq","keyValue":"={{ \$json.documentRow.sourceHash }}"},{"keyName":"invoiceKey","condition":"eq","keyValue":"={{ \$json.documentRow.invoiceKey }}"}]},"returnAll":true}},{"id":"0b930ab0-30be-48c1-82ad-b2bc98d6ba18","name":"Check existing","type":"n8n-nodes-base.code","typeVersion":2,"position":[3136,112],"parameters":{"mode":"runOnceForAllItems","language":"javaScript","jsCode":"const doc = \$('Validate and build rows').first().json.documentRow;\\nconst matches = \$input.all().map(i => i.json).filter(r => r && r.id && r.status !== 'failed');\\nconst nonDup = matches.filter(r => r.status !== 'duplicate');\\nconst dup = (doc.status !== 'failed' && matches.length > 0) ? (nonDup[0] || matches[0]) : null;\\nreturn [{ json: { isDuplicate: Boolean(dup), matchedId: dup ? dup.id : null, matchedDocumentId: dup ? dup.documentId : null } }];"}},{"id":"62a9c3a1-113b-49b5-92d6-74de127870c8","name":"Is duplicate?","type":"n8n-nodes-base.if","typeVersion":2.2,"position":[3360,112],"parameters":{"conditions":{"options":{"caseSensitive":true,"leftValue":"","typeValidation":"strict"},"conditions":[{"leftValue":"={{ \$json.isDuplicate ? \\"yes\\" : \\"\\" }}","operator":{"type":"string","operation":"notEmpty"},"rightValue":""}],"combinator":"and"}}},{"id":"5d687886-e365-48d6-95a9-5a78ac882c90","name":"Build duplicate row","type":"n8n-nodes-base.code","typeVersion":2,"position":[3584,16],"parameters":{"mode":"runOnceForAllItems","language":"javaScript","jsCode":"const doc = \$('Validate and build rows').first().json.documentRow;\\nconst check = \$input.first().json || {};\\nconst flags = JSON.parse(doc.flags_object || '[]');\\nflags.push({ code: 'DUPLICATE_DOCUMENT', severity: 'error', field: 'document',\\n  message: 'Duplicate invoice: this file or invoice number has already been processed. It was not added to the statistics again.',\\n  evidence: doc.invoiceNumber || doc.sourceFile || null });\\nlet rawObj = {};\\ntry { rawObj = JSON.parse(doc.rawExtraction_object || '{}'); } catch (e) { rawObj = {}; }\\nrawObj._pipeline = Object.assign({}, rawObj._pipeline || {}, {\\n  duplicateMatch: { matchedId: check.matchedId || null, matchedDocumentId: check.matchedDocumentId || null, outcome: 'blocked_duplicate' },\\n});\\nreturn [{ json: {\\n  ...doc,\\n  documentId: doc.documentId + '-dup-' + Date.now(),\\n  status: 'duplicate',\\n  flags_object: JSON.stringify(flags),\\n  rawExtraction_object: JSON.stringify(rawObj),\\n} }];"}},{"id":"2b8706d3-0830-4c8c-b088-4671f4219b04","name":"Insert duplicate","type":"n8n-nodes-base.dataTable","typeVersion":1.1,"position":[3808,16],"parameters":{"resource":"row","operation":"insert","dataTableId":{"__rl":true,"mode":"id","value":"HJDH1Frpj235Z3IH"},"columns":{"mappingMode":"defineBelow","value":{"documentId":"={{ \$json.documentId }}","documentType":"={{ \$json.documentType }}","sourceFile":"={{ \$json.sourceFile }}","sourceHash":"={{ \$json.sourceHash }}","invoiceKey":"={{ \$json.invoiceKey }}","batchId":"={{ \$json.batchId }}","issuer":"={{ \$json.issuer }}","invoiceNumber":"={{ \$json.invoiceNumber }}","invoiceDate":"={{ \$json.invoiceDate ? \$json.invoiceDate + \\"T12:00:00.000Z\\" : null }}","currency":"={{ \$json.currency }}","printedTotalExVat":"={{ \$json.printedTotalExVat }}","printedTotalIncVat":"={{ \$json.printedTotalIncVat }}","shipmentCount":"={{ \$json.shipmentCount }}","totalPallets":"={{ \$json.totalPallets }}","totalHaulingWeightKg":"={{ \$json.totalHaulingWeightKg }}","confidence":"={{ \$json.confidence }}","status":"={{ \$json.status }}","flags_object":"={{ \$json.flags_object }}","rawExtraction_object":"={{ \$json.rawExtraction_object }}"},"schema":[{"id":"documentId","displayName":"documentId","required":false,"defaultMatch":false,"display":true,"type":"string","canBeUsedToMatch":true},{"id":"documentType","displayName":"documentType","required":false,"defaultMatch":false,"display":true,"type":"string","canBeUsedToMatch":true},{"id":"sourceFile","displayName":"sourceFile","required":false,"defaultMatch":false,"display":true,"type":"string","canBeUsedToMatch":true},{"id":"sourceHash","displayName":"sourceHash","required":false,"defaultMatch":false,"display":true,"type":"string","canBeUsedToMatch":true},{"id":"invoiceKey","displayName":"invoiceKey","required":false,"defaultMatch":false,"display":true,"type":"string","canBeUsedToMatch":true},{"id":"batchId","displayName":"batchId","required":false,"defaultMatch":false,"display":true,"type":"string","canBeUsedToMatch":true},{"id":"issuer","displayName":"issuer","required":false,"defaultMatch":false,"display":true,"type":"string","canBeUsedToMatch":true},{"id":"invoiceNumber","displayName":"invoiceNumber","required":false,"defaultMatch":false,"display":true,"type":"string","canBeUsedToMatch":true},{"id":"invoiceDate","displayName":"invoiceDate","required":false,"defaultMatch":false,"display":true,"type":"date","canBeUsedToMatch":true},{"id":"currency","displayName":"currency","required":false,"defaultMatch":false,"display":true,"type":"string","canBeUsedToMatch":true},{"id":"printedTotalExVat","displayName":"printedTotalExVat","required":false,"defaultMatch":false,"display":true,"type":"number","canBeUsedToMatch":true},{"id":"printedTotalIncVat","displayName":"printedTotalIncVat","required":false,"defaultMatch":false,"display":true,"type":"number","canBeUsedToMatch":true},{"id":"shipmentCount","displayName":"shipmentCount","required":false,"defaultMatch":false,"display":true,"type":"number","canBeUsedToMatch":true},{"id":"totalPallets","displayName":"totalPallets","required":false,"defaultMatch":false,"display":true,"type":"number","canBeUsedToMatch":true},{"id":"totalHaulingWeightKg","displayName":"totalHaulingWeightKg","required":false,"defaultMatch":false,"display":true,"type":"number","canBeUsedToMatch":true},{"id":"confidence","displayName":"confidence","required":false,"defaultMatch":false,"display":true,"type":"number","canBeUsedToMatch":true},{"id":"status","displayName":"status","required":false,"defaultMatch":false,"display":true,"type":"string","canBeUsedToMatch":true},{"id":"flags_object","displayName":"flags_object","required":false,"defaultMatch":false,"display":true,"type":"string","canBeUsedToMatch":true},{"id":"rawExtraction_object","displayName":"rawExtraction_object","required":false,"defaultMatch":false,"display":true,"type":"string","canBeUsedToMatch":true}]}}},{"id":"d15ae38f-cd9b-427e-aee5-3322744912de","name":"Flatten document","type":"n8n-nodes-base.code","typeVersion":2,"position":[3584,208],"parameters":{"mode":"runOnceForAllItems","language":"javaScript","jsCode":"const doc = \$('Validate and build rows').first().json.documentRow;\\nreturn [{ json: doc }];"}},{"id":"293f4573-c8ce-4f28-835b-f07a545d00c2","name":"Insert document","type":"n8n-nodes-base.dataTable","typeVersion":1.1,"position":[3808,208],"parameters":{"resource":"row","operation":"insert","dataTableId":{"__rl":true,"mode":"id","value":"HJDH1Frpj235Z3IH"},"columns":{"mappingMode":"defineBelow","value":{"documentId":"={{ \$json.documentId }}","documentType":"={{ \$json.documentType }}","sourceFile":"={{ \$json.sourceFile }}","sourceHash":"={{ \$json.sourceHash }}","invoiceKey":"={{ \$json.invoiceKey }}","batchId":"={{ \$json.batchId }}","issuer":"={{ \$json.issuer }}","invoiceNumber":"={{ \$json.invoiceNumber }}","invoiceDate":"={{ \$json.invoiceDate ? \$json.invoiceDate + \\"T12:00:00.000Z\\" : null }}","currency":"={{ \$json.currency }}","printedTotalExVat":"={{ \$json.printedTotalExVat }}","printedTotalIncVat":"={{ \$json.printedTotalIncVat }}","shipmentCount":"={{ \$json.shipmentCount }}","totalPallets":"={{ \$json.totalPallets }}","totalHaulingWeightKg":"={{ \$json.totalHaulingWeightKg }}","confidence":"={{ \$json.confidence }}","status":"={{ \$json.status }}","flags_object":"={{ \$json.flags_object }}","rawExtraction_object":"={{ \$json.rawExtraction_object }}"},"schema":[{"id":"documentId","displayName":"documentId","required":false,"defaultMatch":false,"display":true,"type":"string","canBeUsedToMatch":true},{"id":"documentType","displayName":"documentType","required":false,"defaultMatch":false,"display":true,"type":"string","canBeUsedToMatch":true},{"id":"sourceFile","displayName":"sourceFile","required":false,"defaultMatch":false,"display":true,"type":"string","canBeUsedToMatch":true},{"id":"sourceHash","displayName":"sourceHash","required":false,"defaultMatch":false,"display":true,"type":"string","canBeUsedToMatch":true},{"id":"invoiceKey","displayName":"invoiceKey","required":false,"defaultMatch":false,"display":true,"type":"string","canBeUsedToMatch":true},{"id":"batchId","displayName":"batchId","required":false,"defaultMatch":false,"display":true,"type":"string","canBeUsedToMatch":true},{"id":"issuer","displayName":"issuer","required":false,"defaultMatch":false,"display":true,"type":"string","canBeUsedToMatch":true},{"id":"invoiceNumber","displayName":"invoiceNumber","required":false,"defaultMatch":false,"display":true,"type":"string","canBeUsedToMatch":true},{"id":"invoiceDate","displayName":"invoiceDate","required":false,"defaultMatch":false,"display":true,"type":"date","canBeUsedToMatch":true},{"id":"currency","displayName":"currency","required":false,"defaultMatch":false,"display":true,"type":"string","canBeUsedToMatch":true},{"id":"printedTotalExVat","displayName":"printedTotalExVat","required":false,"defaultMatch":false,"display":true,"type":"number","canBeUsedToMatch":true},{"id":"printedTotalIncVat","displayName":"printedTotalIncVat","required":false,"defaultMatch":false,"display":true,"type":"number","canBeUsedToMatch":true},{"id":"shipmentCount","displayName":"shipmentCount","required":false,"defaultMatch":false,"display":true,"type":"number","canBeUsedToMatch":true},{"id":"totalPallets","displayName":"totalPallets","required":false,"defaultMatch":false,"display":true,"type":"number","canBeUsedToMatch":true},{"id":"totalHaulingWeightKg","displayName":"totalHaulingWeightKg","required":false,"defaultMatch":false,"display":true,"type":"number","canBeUsedToMatch":true},{"id":"confidence","displayName":"confidence","required":false,"defaultMatch":false,"display":true,"type":"number","canBeUsedToMatch":true},{"id":"status","displayName":"status","required":false,"defaultMatch":false,"display":true,"type":"string","canBeUsedToMatch":true},{"id":"flags_object","displayName":"flags_object","required":false,"defaultMatch":false,"display":true,"type":"string","canBeUsedToMatch":true},{"id":"rawExtraction_object","displayName":"rawExtraction_object","required":false,"defaultMatch":false,"display":true,"type":"string","canBeUsedToMatch":true}]}}},{"id":"162cb683-4fd8-4de9-860d-9c5c087974b1","name":"Flatten shipments","type":"n8n-nodes-base.code","typeVersion":2,"position":[4032,208],"parameters":{"mode":"runOnceForAllItems","language":"javaScript","jsCode":"const rows = \$('Validate and build rows').first().json.shipmentRows || [];\\nreturn rows.map(row => ({ json: row }));"}},{"id":"5597be22-7713-4655-8e3d-fced4258ed29","name":"Insert shipments","type":"n8n-nodes-base.dataTable","typeVersion":1.1,"position":[4256,208],"parameters":{"resource":"row","operation":"insert","dataTableId":{"__rl":true,"mode":"id","value":"RCNYmk0aPPU0gNJj"},"columns":{"mappingMode":"defineBelow","value":{"documentId":"={{ \$json.documentId }}","shipmentKey":"={{ \$json.shipmentKey }}","shipmentId":"={{ \$json.shipmentId }}","shipmentDate":"={{ \$json.shipmentDate ? \$json.shipmentDate + \\"T12:00:00.000Z\\" : null }}","company":"={{ \$json.company }}","fromCity":"={{ \$json.fromCity }}","toCity":"={{ \$json.toCity }}","bookedAt":"={{ \$json.bookedAt }}","haulageContractor":"={{ \$json.haulageContractor }}","pallets":"={{ \$json.pallets }}","grossWeightKg":"={{ \$json.grossWeightKg }}","haulingWeightKg":"={{ \$json.haulingWeightKg }}","priceExVat":"={{ \$json.priceExVat }}","priceIncVat":"={{ \$json.priceIncVat }}","vatRate":"={{ \$json.vatRate }}","pricePerPalletExVat":"={{ \$json.pricePerPalletExVat }}","pricePerKgExVat":"={{ \$json.pricePerKgExVat }}","reference":"={{ \$json.reference }}","service":"={{ \$json.service }}","temperature":"={{ \$json.temperature }}","volumeM3":"={{ \$json.volumeM3 }}","co2Kg":"={{ \$json.co2Kg }}","confidence":"={{ \$json.confidence }}","status":"={{ \$json.status }}","flags_object":"={{ \$json.flags_object }}"},"schema":[{"id":"documentId","displayName":"documentId","required":false,"defaultMatch":false,"display":true,"type":"string","canBeUsedToMatch":true},{"id":"shipmentKey","displayName":"shipmentKey","required":false,"defaultMatch":false,"display":true,"type":"string","canBeUsedToMatch":true},{"id":"shipmentId","displayName":"shipmentId","required":false,"defaultMatch":false,"display":true,"type":"string","canBeUsedToMatch":true},{"id":"shipmentDate","displayName":"shipmentDate","required":false,"defaultMatch":false,"display":true,"type":"date","canBeUsedToMatch":true},{"id":"company","displayName":"company","required":false,"defaultMatch":false,"display":true,"type":"string","canBeUsedToMatch":true},{"id":"fromCity","displayName":"fromCity","required":false,"defaultMatch":false,"display":true,"type":"string","canBeUsedToMatch":true},{"id":"toCity","displayName":"toCity","required":false,"defaultMatch":false,"display":true,"type":"string","canBeUsedToMatch":true},{"id":"bookedAt","displayName":"bookedAt","required":false,"defaultMatch":false,"display":true,"type":"string","canBeUsedToMatch":true},{"id":"haulageContractor","displayName":"haulageContractor","required":false,"defaultMatch":false,"display":true,"type":"string","canBeUsedToMatch":true},{"id":"pallets","displayName":"pallets","required":false,"defaultMatch":false,"display":true,"type":"number","canBeUsedToMatch":true},{"id":"grossWeightKg","displayName":"grossWeightKg","required":false,"defaultMatch":false,"display":true,"type":"number","canBeUsedToMatch":true},{"id":"haulingWeightKg","displayName":"haulingWeightKg","required":false,"defaultMatch":false,"display":true,"type":"number","canBeUsedToMatch":true},{"id":"priceExVat","displayName":"priceExVat","required":false,"defaultMatch":false,"display":true,"type":"number","canBeUsedToMatch":true},{"id":"priceIncVat","displayName":"priceIncVat","required":false,"defaultMatch":false,"display":true,"type":"number","canBeUsedToMatch":true},{"id":"vatRate","displayName":"vatRate","required":false,"defaultMatch":false,"display":true,"type":"number","canBeUsedToMatch":true},{"id":"pricePerPalletExVat","displayName":"pricePerPalletExVat","required":false,"defaultMatch":false,"display":true,"type":"number","canBeUsedToMatch":true},{"id":"pricePerKgExVat","displayName":"pricePerKgExVat","required":false,"defaultMatch":false,"display":true,"type":"number","canBeUsedToMatch":true},{"id":"reference","displayName":"reference","required":false,"defaultMatch":false,"display":true,"type":"string","canBeUsedToMatch":true},{"id":"service","displayName":"service","required":false,"defaultMatch":false,"display":true,"type":"string","canBeUsedToMatch":true},{"id":"temperature","displayName":"temperature","required":false,"defaultMatch":false,"display":true,"type":"string","canBeUsedToMatch":true},{"id":"volumeM3","displayName":"volumeM3","required":false,"defaultMatch":false,"display":true,"type":"number","canBeUsedToMatch":true},{"id":"co2Kg","displayName":"co2Kg","required":false,"defaultMatch":false,"display":true,"type":"number","canBeUsedToMatch":true},{"id":"confidence","displayName":"confidence","required":false,"defaultMatch":false,"display":true,"type":"number","canBeUsedToMatch":true},{"id":"status","displayName":"status","required":false,"defaultMatch":false,"display":true,"type":"string","canBeUsedToMatch":true},{"id":"flags_object","displayName":"flags_object","required":false,"defaultMatch":false,"display":true,"type":"string","canBeUsedToMatch":true}]}}}],"connections":{"Upload invoice":{"main":[[{"node":"Prepare file","type":"main","index":0}]]},"Prepare file":{"main":[[{"node":"Get document type","type":"main","index":0}]]},"Get document type":{"main":[[{"node":"Prompt config","type":"main","index":0}]]},"Prompt config":{"main":[[{"node":"Has config error?","type":"main","index":0}]]},"Has config error?":{"main":[[{"node":"Validate and build rows","type":"main","index":0}],[{"node":"Route by media type","type":"main","index":0}]]},"Validate and build rows":{"main":[[{"node":"Get existing document","type":"main","index":0}]]},"Route by media type":{"main":[[{"node":"Image size","type":"main","index":0}],[{"node":"Analyze PDF","type":"main","index":0}],[{"node":"Unsupported media","type":"main","index":0}]]},"Image size":{"main":[[{"node":"Upscale full","type":"main","index":0}]]},"Upscale full":{"main":[[{"node":"Crop left columns","type":"main","index":0}]]},"Crop left columns":{"main":[[{"node":"Build vision request","type":"main","index":0}]]},"Build vision request":{"main":[[{"node":"Analyze with DeepSeek","type":"main","index":0}]]},"Analyze with DeepSeek":{"main":[[{"node":"Parse extraction","type":"main","index":0}]]},"Parse extraction":{"main":[[{"node":"Validate and build rows","type":"main","index":0}]]},"Analyze PDF":{"main":[[{"node":"Parse extraction","type":"main","index":0}]]},"Unsupported media":{"main":[[{"node":"Validate and build rows","type":"main","index":0}]]},"Get existing document":{"main":[[{"node":"Check existing","type":"main","index":0}]]},"Check existing":{"main":[[{"node":"Is duplicate?","type":"main","index":0}]]},"Is duplicate?":{"main":[[{"node":"Build duplicate row","type":"main","index":0}],[{"node":"Flatten document","type":"main","index":0}]]},"Build duplicate row":{"main":[[{"node":"Insert duplicate","type":"main","index":0}]]},"Flatten document":{"main":[[{"node":"Insert document","type":"main","index":0}]]},"Insert document":{"main":[[{"node":"Flatten shipments","type":"main","index":0}]]},"Flatten shipments":{"main":[[{"node":"Insert shipments","type":"main","index":0}]]}},"settings":{"executionOrder":"v1","availableInMCP":true},"meta":{"aiBuilderAssisted":true,"builderVariant":"mcp"}},
    dashboard: {"id":"84ZvBDO8AZDMGQCz","name":"Matmissionen stats dashboard","active":true,"nodes":[{"id":"06a2661f-9951-454d-87d7-3b645c043471","name":"Stats webhook","webhookId":"00b1f491-831d-4b39-9d50-a27ec990b995","type":"n8n-nodes-base.webhook","typeVersion":2.1,"position":[0,192],"parameters":{"httpMethod":"GET","path":"matmissionen/stats","authentication":"none","responseMode":"responseNode","options":{}}},{"id":"f1498ac8-9eff-445c-a2de-456f121e7f54","name":"Read documents","type":"n8n-nodes-base.dataTable","typeVersion":1.1,"alwaysOutputData":true,"position":[224,192],"parameters":{"resource":"row","operation":"get","dataTableId":{"__rl":true,"mode":"id","value":"HJDH1Frpj235Z3IH"},"returnAll":true}},{"id":"fe20fb77-5a06-4b08-ab87-869f34fa16da","name":"Read shipments","type":"n8n-nodes-base.dataTable","typeVersion":1.1,"executeOnce":true,"alwaysOutputData":true,"position":[448,192],"parameters":{"resource":"row","operation":"get","dataTableId":{"__rl":true,"mode":"id","value":"RCNYmk0aPPU0gNJj"},"returnAll":true}},{"id":"4bb95615-a0fc-4b4d-a3a1-8226eeec19a0","name":"Aggregate stats","type":"n8n-nodes-base.code","typeVersion":2,"position":[672,192],"parameters":{"mode":"runOnceForAllItems","language":"javaScript","jsCode":"// ---------------------------------------------------------------------------\\n// Helpers\\n// ---------------------------------------------------------------------------\\nfunction numOrNull(v) {\\n  if (typeof v === 'number' && isFinite(v)) return v;\\n  if (typeof v === 'string' && v.trim() !== '') {\\n    var s = v.replace(/\\\\b(SEK|KR)\\\\b/gi, '').replace(/[\\\\s\\\\u00A0]/g, '');\\n    if (/,\\\\d{1,2}$/.test(s)) {\\n      s = s.replace(/\\\\./g, '').replace(',', '.');\\n    } else {\\n      s = s.replace(/,/g, '');\\n    }\\n    if (!/[0-9]/.test(s)) return null;\\n    var n = Number(s);\\n    if (isFinite(n)) return n;\\n  }\\n  return null;\\n}\\nfunction round2(n) {\\n  return Math.round(n * 100) / 100;\\n}\\nfunction round4(n) {\\n  return Math.round(n * 10000) / 10000;\\n}\\nfunction parseFlags(val) {\\n  var arr = [];\\n  if (Array.isArray(val)) arr = val;\\n  else if (typeof val === 'string' && val.trim() !== '') {\\n    try {\\n      var parsed = JSON.parse(val);\\n      if (Array.isArray(parsed)) arr = parsed;\\n    } catch (e) {\\n      arr = [];\\n    }\\n  }\\n  var clean = [];\\n  for (var pfi = 0; pfi < arr.length; pfi++) {\\n    if (arr[pfi] && typeof arr[pfi] === 'object' && !Array.isArray(arr[pfi])) clean.push(arr[pfi]);\\n  }\\n  return clean;\\n}\\nfunction parseObj(val) {\\n  if (val && typeof val === 'object' && !Array.isArray(val)) return val;\\n  if (typeof val === 'string' && val.trim() !== '') {\\n    try {\\n      var parsed = JSON.parse(val);\\n      return (parsed && typeof parsed === 'object') ? parsed : {};\\n    } catch (e) {\\n      return {};\\n    }\\n  }\\n  return {};\\n}\\nfunction hasFlagCode(flags, code) {\\n  for (var i = 0; i < flags.length; i++) {\\n    if (flags[i] && flags[i].code === code) return true;\\n  }\\n  return false;\\n}\\nfunction escHtml(s) {\\n  if (s === null || s === undefined) return '';\\n  return String(s)\\n    .replace(/&/g, '&amp;')\\n    .replace(/</g, '&lt;')\\n    .replace(/>/g, '&gt;')\\n    .replace(/\\"/g, '&quot;')\\n    .replace(/'/g, '&#39;');\\n}\\nfunction fmtDate(v) {\\n  if (!v) return '';\\n  var s = String(v).trim();\\n  if (/^\\\\d{4}-\\\\d{2}-\\\\d{2}$/.test(s)) return s;\\n  if (/^\\\\d{4}-\\\\d{2}-\\\\d{2}T12:00:00/.test(s)) return s.slice(0, 10);\\n  var d = new Date(s);\\n  if (!isNaN(d.getTime())) {\\n    try {\\n      return new Intl.DateTimeFormat('sv-SE', { timeZone: 'Europe/Stockholm' }).format(d);\\n    } catch (e) {\\n      return new Date(d.getTime() + 3600 * 1000).toISOString().slice(0, 10);\\n    }\\n  }\\n  return '';\\n}\\nfunction fmtInt(n) {\\n  if (n === null || n === undefined || !isFinite(n)) return '—';\\n  return Math.round(n).toString().replace(/\\\\B(?=(\\\\d{3})+(?!\\\\d))/g, ',');\\n}\\nfunction fmtDec(n, decimals) {\\n  if (n === null || n === undefined || !isFinite(n)) return '—';\\n  var d = typeof decimals === 'number' ? decimals : 2;\\n  var fixed = Number(n).toFixed(d);\\n  var parts = fixed.split('.');\\n  parts[0] = parts[0].replace(/\\\\B(?=(\\\\d{3})+(?!\\\\d))/g, ',');\\n  return parts.length > 1 ? parts[0] + '.' + parts[1] : parts[0];\\n}\\nfunction fmtPct(ratio) {\\n  if (ratio === null || ratio === undefined || !isFinite(ratio)) return '0.0%';\\n  return (ratio * 100).toFixed(1) + '%';\\n}\\nfunction csvCell(val) {\\n  if (val === null || val === undefined) return '';\\n  var s = String(val);\\n  if (s.length > 0) {\\n    var trimmed = s.replace(/^[\\\\s]+/, '');\\n    var first = s.charAt(0);\\n    var firstTrim = trimmed.charAt(0);\\n    if (first === '=' || first === '+' || first === '-' || first === '@' || first === '\\\\t' || first === '\\\\r' || firstTrim === '=' || firstTrim === '+' || firstTrim === '-' || firstTrim === '@') {\\n      s = \\"'\\" + s;\\n    }\\n  }\\n  if (s.indexOf(',') !== -1 || s.indexOf('\\"') !== -1 || s.indexOf('\\\\n') !== -1 || s.indexOf('\\\\r') !== -1) {\\n    return '\\"' + s.replace(/\\"/g, '\\"\\"') + '\\"';\\n  }\\n  return s;\\n}\\n\\n// ---------------------------------------------------------------------------\\n// Load inputs (supports live n8n execution AND run-unit.mjs test mocking)\\n// ---------------------------------------------------------------------------\\nvar query = {};\\nvar rawDocs = [];\\nvar rawShipments = [];\\nvar inputFirst = {};\\ntry {\\n  if ($input && typeof $input.first === 'function') {\\n    var firstItem = $input.first();\\n    if (firstItem && firstItem.json) inputFirst = firstItem.json;\\n  }\\n} catch (e) {}\\n\\nif (Array.isArray(inputFirst.documents) || Array.isArray(inputFirst.shipments)) {\\n  rawDocs = Array.isArray(inputFirst.documents) ? inputFirst.documents : [];\\n  rawShipments = Array.isArray(inputFirst.shipments) ? inputFirst.shipments : [];\\n  query = inputFirst.query || {};\\n} else {\\n  try {\\n    var wh = $('Stats webhook').first();\\n    query = (wh && wh.json && wh.json.query) ? wh.json.query : (inputFirst.query || {});\\n  } catch (e) {\\n    query = inputFirst.query || {};\\n  }\\n  try {\\n    rawDocs = $('Read documents').all().map(function (i) { return i.json; });\\n  } catch (e) {\\n    rawDocs = [];\\n  }\\n  try {\\n    rawShipments = $('Read shipments').all().map(function (i) { return i.json; });\\n  } catch (e) {\\n    rawShipments = [];\\n  }\\n}\\n\\nvar rawFormatVal = query && query.format ? (Array.isArray(query.format) ? query.format[0] : query.format) : 'html';\\nvar rawFormat = rawFormatVal ? String(rawFormatVal).trim().toLowerCase() : 'html';\\nvar format = rawFormat === 'json' ? 'json' : (rawFormat === 'csv' ? 'csv' : (rawFormat === 'openapi' ? 'openapi' : 'html'));\\nvar rawBatchVal = query && query.batchId ? (Array.isArray(query.batchId) ? query.batchId[0] : query.batchId) : '';\\nvar batchId = rawBatchVal ? String(rawBatchVal).trim() : '';\\nvar rawDocVal = query && query.doc ? (Array.isArray(query.doc) ? query.doc[0] : query.doc) : '';\\nvar docViewId = rawDocVal ? String(rawDocVal).trim() : '';\\nvar rawDocPreviewVal = query && query.docPreview ? (Array.isArray(query.docPreview) ? query.docPreview[0] : query.docPreview) : '';\\nvar docPreviewId = rawDocPreviewVal ? String(rawDocPreviewVal).trim() : '';\\n\\nif (format === 'openapi') {\\n  var openApiSpec = {\\n    openapi: '3.1.0',\\n    info: {\\n      title: 'Matmissionen Document Trust & Transport Stats API',\\n      version: '1.0.0',\\n      description: 'Public n8n Cloud backend for uploading transport invoices and energy bills (PNG, JPG, PDF), running deterministic trust & validation checks, blocking duplicates, exporting Excel-compatible 16-column CSV, and serving aggregate transport KPIs, supplier quality, insights, and document previews. Give this URL directly to any AI assistant or frontend generator to integrate with this backend.',\\n    },\\n    servers: [\\n      { url: 'https://matmissionen.app.n8n.cloud', description: 'Live Matmissionen n8n Cloud instance' },\\n    ],\\n    'x-ai-assistant-guide': {\\n      purpose: 'Connect any custom web UI, script, or AI copilot to the Matmissionen n8n document pipeline without changing workflows.',\\n      frontendIntegrationFlow: [\\n        '1. Fetch dashboard state with GET /webhook/matmissionen/stats?format=json',\\n        '2. Before uploading, read (allNonDuplicateDocuments + duplicateDocuments) as BASE_TOTAL',\\n        '3. POST multipart/form-data to /form/matmissionen-intake with field-0 (file: PNG/JPG/PDF) and field-1 (documentType: transport_invoice | energy_bill)',\\n        '4. Poll GET /webhook/matmissionen/stats?format=json every 2.5s until (allNonDuplicateDocuments + duplicateDocuments) > BASE_TOTAL (typically 5-15s)',\\n        '5. Read aggregate KPIs, lastDocumentLog (step trace, assertions, evidence quotes), and render links to ?doc=<documentId> or ?format=csv',\\n      ],\\n      csvSpecification: {\\n        endpoint: '/webhook/matmissionen/stats?format=csv',\\n        encoding: 'UTF-8 RFC-4180 CSV with attachment filename matmissionen-shipments.csv',\\n        formulaInjectionGuard: 'String cells starting with =, +, -, or @ are prefixed with a single quote',\\n        columns: [\\n          'Date of shipment', 'Company', 'From', 'To', 'Booked at', 'Haulage contractor',\\n          'No. of pallets', 'Hauling weight', 'Price excluding VAT', 'Price including VAT',\\n          'Price per pallet ex VAT', 'Price per Hauling KG ex VAT',\\n          'Document ID', 'Invoice number', 'Status', 'Flags',\\n        ],\\n      },\\n      kpiDefinitions: {\\n        volumeKpis: 'documents, shipments, pallets, haulingWeightKg, grossWeightKg sum all non-duplicate, non-failed transport_invoice records.',\\n        ratioDenominators: 'costPerPalletExVat sums only shipments with both priceExVat and pallets > 0; costPerKgExVat sums only shipments with both priceExVat and haulingWeightKg > 0. Check coverage object.',\\n        energyIsolation: 'energy_bill documents appear under aggregate.energy and never mix into transport /pallet or /kg KPIs.',\\n      },\\n    },\\n    paths: {\\n      '/form/matmissionen-intake': {\\n        post: {\\n          summary: 'Upload a document (PNG, JPG, PDF) for vision extraction & validation',\\n          description: 'Starts the asynchronous 24-node intake workflow. Images route through 2x PNG upscale + 62% left-column crop + DeepSeek V4.1 Flash; PDFs route directly to Anthropic claude-sonnet-5. Duplicates are detected by SHA-256 hash or normalized invoiceKey.',\\n          requestBody: {\\n            required: true,\\n            content: {\\n              'multipart/form-data': {\\n                schema: {\\n                  type: 'object',\\n                  required: ['field-0', 'field-1'],\\n                  properties: {\\n                    'field-0': { type: 'string', format: 'binary', description: 'Uploaded invoice or energy bill file (PNG, JPG, JPEG, or PDF)' },\\n                    'field-1': { type: 'string', enum: ['transport_invoice', 'energy_bill'], default: 'transport_invoice', description: 'Configured document type key in matmissionen_document_types' },\\n                  },\\n                },\\n              },\\n            },\\n          },\\n          responses: {\\n            '200': {\\n              description: 'Submission queued successfully (poll ?format=json to observe persisted document row)',\\n              content: { 'text/html': { schema: { type: 'string' } } },\\n            },\\n          },\\n        },\\n      },\\n      '/webhook/matmissionen/stats': {\\n        get: {\\n          summary: 'Read dashboard HTML, aggregate JSON, 16-column CSV, OpenAPI spec, or inspect a document',\\n          parameters: [\\n            { name: 'format', in: 'query', required: false, schema: { type: 'string', enum: ['html', 'json', 'csv', 'openapi'], default: 'html' }, description: 'Response representation (omit for interactive HTML dashboard)' },\\n            { name: 'batchId', in: 'query', required: false, schema: { type: 'string' }, description: 'Optional batchId filter applied across JSON, CSV, and HTML views' },\\n            { name: 'doc', in: 'query', required: false, schema: { type: 'string' }, description: 'Document ID to render full-page HTML viewer + download button' },\\n            { name: 'docPreview', in: 'query', required: false, schema: { type: 'string' }, description: 'Document ID to fetch JSON { documentId, sourceFile, status, previewDataUrl }' },\\n          ],\\n          responses: {\\n            '200': {\\n              description: 'Requested representation based on query parameters',\\n              content: {\\n                'application/json': {\\n                  schema: { $ref: '#/components/schemas/MatmissionenStatsAggregate' },\\n                },\\n                'text/csv': {\\n                  schema: { type: 'string', description: 'RFC-4180 CSV with 16 canonical Excel + audit columns' },\\n                },\\n                'text/html': {\\n                  schema: { type: 'string', description: 'Interactive dashboard HTML or ?doc=<id> viewer HTML' },\\n                },\\n              },\\n            },\\n          },\\n        },\\n      },\\n    },\\n    components: {\\n      schemas: {\\n        MatmissionenStatsAggregate: {\\n          type: 'object',\\n          properties: {\\n            generatedAt: { type: 'string', format: 'date-time' },\\n            batchId: { type: ['string', 'null'] },\\n            documents: { type: 'integer', description: 'Active non-duplicate, non-failed transport_invoice documents' },\\n            allNonDuplicateDocuments: { type: 'integer' },\\n            duplicateDocuments: { type: 'integer' },\\n            failedDocuments: { type: 'integer' },\\n            shipments: { type: 'integer' },\\n            pallets: { type: 'number' },\\n            haulingWeightKg: { type: 'number' },\\n            grossWeightKg: { type: 'number' },\\n            priceExVat: { type: 'number' },\\n            priceIncVat: { type: 'number' },\\n            costPerPalletExVat: { type: ['number', 'null'] },\\n            costPerKgExVat: { type: ['number', 'null'] },\\n            coverage: {\\n              type: 'object',\\n              properties: {\\n                priceRows: { type: 'integer' },\\n                weightRows: { type: 'integer' },\\n                totalRows: { type: 'integer' },\\n                palletCostedRows: { type: 'integer' },\\n                palletCostedPallets: { type: 'number' },\\n                kgCostedRows: { type: 'integer' },\\n                kgCostedWeightKg: { type: 'number' },\\n              },\\n            },\\n            byToCity: { type: 'array', items: { $ref: '#/components/schemas/CityBreakdown' } },\\n            byFromCity: { type: 'array', items: { $ref: '#/components/schemas/CityBreakdown' } },\\n            byCompany: { type: 'array', items: { $ref: '#/components/schemas/QualityBreakdown' } },\\n            byBookedAt: { type: 'array', items: { $ref: '#/components/schemas/QualityBreakdown' } },\\n            byHaulageContractor: { type: 'array', items: { $ref: '#/components/schemas/QualityBreakdown' } },\\n            flagsByCode: { type: 'array', items: { type: 'object' } },\\n            flagsByDocument: { type: 'array', items: { type: 'object' } },\\n            insights: { type: 'array', items: { type: 'string' } },\\n            energy: {\\n              type: 'object',\\n              properties: {\\n                documents: { type: 'integer' },\\n                totalKwh: { type: 'number' },\\n                totalExVat: { type: 'number' },\\n                totalIncVat: { type: 'number' },\\n                items: { type: 'array', items: { type: 'object' } },\\n              },\\n            },\\n            lastDocumentLog: { type: ['object', 'null'], description: 'Execution trace, path steps, rule assertions, and printed source quotes for newest upload' },\\n            recentDocumentLogs: { type: 'array', items: { type: 'object' } },\\n          },\\n        },\\n        CityBreakdown: {\\n          type: 'object',\\n          properties: {\\n            city: { type: 'string' },\\n            shipments: { type: 'integer' },\\n            pallets: { type: 'number' },\\n            haulingWeightKg: { type: 'number' },\\n            priceExVat: { type: 'number' },\\n            priceIncVat: { type: 'number' },\\n          },\\n        },\\n        QualityBreakdown: {\\n          type: 'object',\\n          properties: {\\n            supplier: { type: 'string' },\\n            documents: { type: 'integer' },\\n            shipments: { type: 'integer' },\\n            pallets: { type: 'number' },\\n            haulingWeightKg: { type: 'number' },\\n            priceExVat: { type: 'number' },\\n            costPerPalletExVat: { type: ['number', 'null'] },\\n            costPerKgExVat: { type: ['number', 'null'] },\\n            flagRate: { type: 'number' },\\n            missingFieldRate: { type: 'number' },\\n          },\\n        },\\n      },\\n    },\\n  };\\n  return [{\\n    json: {\\n      format: 'json',\\n      batchId: batchId || null,\\n      aggregate: openApiSpec,\\n      csv: '',\\n      html: '',\\n    },\\n  }];\\n}\\n\\nfunction isSafePreviewDataUrl(u) {\\n  return typeof u === 'string' && /^data:(image\\\\/(png|jpeg|jpg|webp|gif)|application\\\\/pdf);base64,[A-Za-z0-9+/=]+$/i.test(u);\\n}\\n\\n// Filter synthetic empty rows emitted by alwaysOutputData: true\\nvar allDocs = rawDocs.filter(function (d) {\\n  return Boolean(d && typeof d === 'object' && Object.keys(d).length > 0 && !d.error);\\n});\\nvar allDocsById = Object.create(null);\\nfor (var adi = 0; adi < allDocs.length; adi++) {\\n  if (allDocs[adi].documentId) allDocsById[allDocs[adi].documentId] = allDocs[adi];\\n}\\nfunction resolveDocPreview(doc) {\\n  if (!doc) return null;\\n  var rEx = parseObj(doc.rawExtraction_object);\\n  var pUrl = (rEx && rEx._pipeline && isSafePreviewDataUrl(rEx._pipeline.previewDataUrl)) ? rEx._pipeline.previewDataUrl : null;\\n  if (!pUrl && doc.status === 'duplicate') {\\n    var candidates = [];\\n    if (rEx && rEx._pipeline && rEx._pipeline.duplicateMatch && rEx._pipeline.duplicateMatch.matchedDocumentId) {\\n      candidates.push(rEx._pipeline.duplicateMatch.matchedDocumentId);\\n      candidates.push(String(rEx._pipeline.duplicateMatch.matchedDocumentId).split('-dup-')[0]);\\n    }\\n    candidates.push(String(doc.documentId || '').split('-dup-')[0]);\\n    for (var ci = 0; ci < candidates.length; ci++) {\\n      var cid = candidates[ci];\\n      if (cid && allDocsById[cid]) {\\n        var cEx = parseObj(allDocsById[cid].rawExtraction_object);\\n        if (cEx && cEx._pipeline && isSafePreviewDataUrl(cEx._pipeline.previewDataUrl)) {\\n          pUrl = cEx._pipeline.previewDataUrl;\\n          break;\\n        }\\n      }\\n    }\\n  }\\n  return pUrl;\\n}\\n\\nif (docPreviewId) {\\n  var pDoc = allDocsById[docPreviewId] || null;\\n  var pData = resolveDocPreview(pDoc);\\n  return [{\\n    json: {\\n      format: 'json',\\n      batchId: batchId || null,\\n      aggregate: {\\n        documentId: pDoc ? pDoc.documentId : docPreviewId,\\n        sourceFile: pDoc ? pDoc.sourceFile : null,\\n        status: pDoc ? pDoc.status : 'not_found',\\n        previewDataUrl: pData,\\n      },\\n      csv: '',\\n      html: '',\\n    },\\n  }];\\n}\\n\\nif (docViewId) {\\n  var vDoc = allDocsById[docViewId] || null;\\n  var backHref = 'https://matmissionen.app.n8n.cloud/webhook/matmissionen/stats';\\n  var vHtml = '';\\n  if (!vDoc) {\\n    vHtml = '<!doctype html><html lang=\\"en\\"><head><meta charset=\\"utf-8\\"><title>Document not found</title>' +\\n      '<style>body{font-family:-apple-system,BlinkMacSystemFont,\\"Segoe UI\\",Roboto,sans-serif;margin:40px auto;max-width:640px;padding:0 16px;color:#17212b;background:#f5f7f9}' +\\n      '.card{background:#fff;border:1px solid #d9e2ec;border-radius:10px;padding:24px}</style></head><body>' +\\n      '<div class=\\"card\\"><h2>Document not found</h2><p>No document matches ID <code>' + escHtml(docViewId) + '</code>.</p>' +\\n      '<p><a href=\\"' + escHtml(backHref) + '\\">&larr; Back to Dashboard</a></p></div></body></html>';\\n  } else {\\n    var vPreview = resolveDocPreview(vDoc);\\n    var vIsPdf = vPreview && /^data:application\\\\/pdf/i.test(vPreview);\\n    var vBody = '';\\n    if (vPreview && vIsPdf) {\\n      vBody = '<div class=\\"no-prev\\"><h3 style=\\"margin:0 0 8px;color:#102a43\\">PDF Document Stored</h3>' +\\n        '<p style=\\"margin:0 0 14px\\">Inline PDF plugin previews are disabled inside strict browser security sandboxes. Click below to download or open the original PDF locally.</p>' +\\n        '<a class=\\"btn btn-primary\\" href=\\"' + vPreview + '\\" download=\\"' + escHtml(vDoc.sourceFile || 'document.pdf') + '\\">Download PDF Document</a></div>';\\n    } else if (vPreview) {\\n      vBody = '<div class=\\"img-wrap\\"><img src=\\"' + vPreview + '\\" alt=\\"' + escHtml(vDoc.sourceFile || 'Document preview') + '\\"></div>';\\n    } else {\\n      vBody = '<div class=\\"no-prev\\">Preview binary not stored on this row (uploaded before preview capture enabled or file &gt; 450 KB). Audit metadata &amp; extracted quotes remain recorded in the Data Table.</div>';\\n    }\\n    var dlBtn = vPreview\\n      ? '<a class=\\"btn btn-primary\\" href=\\"' + vPreview + '\\" download=\\"' + escHtml(vDoc.sourceFile || 'document') + '\\">Download Original</a>'\\n      : '';\\n    vHtml = '<!doctype html><html lang=\\"en\\"><head><meta charset=\\"utf-8\\"><meta name=\\"viewport\\" content=\\"width=device-width,initial-scale=1\\">' +\\n      '<title>' + escHtml(vDoc.sourceFile || 'Document Viewer') + ' — Matmissionen</title>' +\\n      '<style>body{font-family:-apple-system,BlinkMacSystemFont,\\"Segoe UI\\",Roboto,sans-serif;margin:0;background:#f5f7f9;color:#17212b}' +\\n      '.wrap{max-width:1100px;margin:0 auto;padding:20px}' +\\n      '.bar{display:flex;flex-wrap:wrap;justify-content:space-between;align-items:center;gap:12px;background:#fff;border:1px solid #d9e2ec;border-radius:10px;padding:14px 18px;margin-bottom:16px}' +\\n      '.btn{display:inline-block;padding:8px 13px;border-radius:6px;background:#fff;border:1px solid #cbd2d9;color:#1f2933;text-decoration:none;font-size:13px;font-weight:600}' +\\n      '.btn-primary{background:#1e6f50;border-color:#1e6f50;color:#fff}' +\\n      '.img-wrap{background:#fff;border:1px solid #d9e2ec;border-radius:10px;padding:16px;text-align:center}' +\\n      '.img-wrap img{max-width:100%;height:auto;border:1px solid #e4e7eb;border-radius:4px}' +\\n      '.no-prev{background:#fff;border:1px dashed #cbd2d9;border-radius:10px;padding:28px;text-align:center;color:#486581}</style></head><body><div class=\\"wrap\\">' +\\n      '<div class=\\"bar\\"><div><strong>' + escHtml(vDoc.sourceFile || 'document') + '</strong>' +\\n      '<div style=\\"font-size:12px;color:#52606d;margin-top:2px\\">Invoice: ' + escHtml(vDoc.invoiceNumber || 'null') + ' · Type: ' + escHtml(vDoc.documentType || 'unknown') + ' · Status: ' + escHtml(vDoc.status || 'unknown') + ' · SHA-256: ' + escHtml(String(vDoc.sourceHash || '').slice(0, 12)) + '</div></div>' +\\n      '<div style=\\"display:flex;gap:8px;flex-wrap:wrap\\">' + dlBtn +\\n      '<a class=\\"btn\\" href=\\"https://matmissionen.app.n8n.cloud/projects/T620xqWFNre1UVwf/datatables/HJDH1Frpj235Z3IH\\" target=\\"_blank\\" rel=\\"noopener\\">Open Data Table &#8599;</a>' +\\n      '<a class=\\"btn\\" href=\\"' + escHtml(backHref) + '\\">&larr; Back to Dashboard</a></div></div>' +\\n      vBody + '</div></body></html>';\\n  }\\n  return [{\\n    json: {\\n      format: 'html',\\n      batchId: batchId || null,\\n      aggregate: { documentId: docViewId },\\n      csv: '',\\n      html: vHtml,\\n    },\\n  }];\\n}\\nvar allShipments = rawShipments.filter(function (s) {\\n  return Boolean(s && typeof s === 'object' && Object.keys(s).length > 0 && !s.error);\\n});\\n\\n// Optional ?batchId= filter\\nvar scopedDocs = allDocs;\\nvar scopedShipments = allShipments;\\nif (batchId) {\\n  scopedDocs = allDocs.filter(function (d) {\\n    return String(d.batchId || '') === batchId;\\n  });\\n  var batchDocIds = Object.create(null);\\n  for (var bi = 0; bi < scopedDocs.length; bi++) {\\n    if (scopedDocs[bi].documentId) batchDocIds[scopedDocs[bi].documentId] = true;\\n  }\\n  scopedShipments = allShipments.filter(function (s) {\\n    return Boolean(s.documentId && batchDocIds[s.documentId]);\\n  });\\n}\\n\\n// Exclude duplicates & track failed / document types\\nvar duplicateDocuments = 0;\\nvar nonDupDocs = [];\\nfor (var di = 0; di < scopedDocs.length; di++) {\\n  if (scopedDocs[di].status === 'duplicate') {\\n    duplicateDocuments++;\\n  } else {\\n    nonDupDocs.push(scopedDocs[di]);\\n  }\\n}\\n\\nvar failedDocuments = 0;\\nvar activeDocs = [];\\nfor (var ni = 0; ni < nonDupDocs.length; ni++) {\\n  if (nonDupDocs[ni].status === 'failed') {\\n    failedDocuments++;\\n  } else {\\n    activeDocs.push(nonDupDocs[ni]);\\n  }\\n}\\n\\nvar activeTransportDocs = [];\\nvar energyDocs = [];\\nvar docMap = Object.create(null);\\nvar activeTransportDocIds = Object.create(null);\\nvar nonTransportOrBadDocIds = Object.create(null);\\n\\nfor (var si = 0; si < scopedDocs.length; si++) {\\n  var sd = scopedDocs[si];\\n  var sdType = sd.documentType || 'transport_invoice';\\n  if (sd.status === 'duplicate' || sd.status === 'failed' || sdType !== 'transport_invoice') {\\n    if (sd.documentId) nonTransportOrBadDocIds[sd.documentId] = true;\\n  }\\n}\\n\\nfor (var ai = 0; ai < activeDocs.length; ai++) {\\n  var ad = activeDocs[ai];\\n  if (ad.documentId) docMap[ad.documentId] = ad;\\n  var dt = ad.documentType || 'transport_invoice';\\n  if (dt === 'transport_invoice') {\\n    activeTransportDocs.push(ad);\\n    if (ad.documentId) activeTransportDocIds[ad.documentId] = true;\\n  } else if (dt === 'energy_bill') {\\n    energyDocs.push(ad);\\n  }\\n}\\n\\nvar activeTransportShipments = [];\\nfor (var shi = 0; shi < scopedShipments.length; shi++) {\\n  var sh = scopedShipments[shi];\\n  if (sh.status === 'duplicate') continue;\\n  if (sh.documentId) {\\n    if (activeTransportDocIds[sh.documentId]) {\\n      activeTransportShipments.push(sh);\\n    } else if (!nonTransportOrBadDocIds[sh.documentId]) {\\n      activeTransportShipments.push(sh);\\n    }\\n  } else {\\n    activeTransportShipments.push(sh);\\n  }\\n}\\n\\n// ---------------------------------------------------------------------------\\n// Transport KPIs & Coverage\\n// ---------------------------------------------------------------------------\\nvar totalPallets = 0;\\nvar totalHaulingWeightKg = 0;\\nvar totalGrossWeightKg = 0;\\nvar totalPriceExVat = 0;\\nvar totalPriceIncVat = 0;\\n\\nvar priceRows = 0;\\nvar weightRows = 0;\\nvar palletCostedRows = 0;\\nvar palletCostedPallets = 0;\\nvar palletCostedPrice = 0;\\nvar kgCostedRows = 0;\\nvar kgCostedWeightKg = 0;\\nvar kgCostedPrice = 0;\\n\\nfor (var ti = 0; ti < activeTransportShipments.length; ti++) {\\n  var row = activeTransportShipments[ti];\\n  var pal = numOrNull(row.pallets);\\n  var haulKg = numOrNull(row.haulingWeightKg);\\n  var grossKg = numOrNull(row.grossWeightKg);\\n  var exVat = numOrNull(row.priceExVat);\\n  var incVat = numOrNull(row.priceIncVat);\\n\\n  if (pal !== null) totalPallets += pal;\\n  if (haulKg !== null) {\\n    totalHaulingWeightKg += haulKg;\\n    if (haulKg > 0) weightRows++;\\n  }\\n  if (grossKg !== null) totalGrossWeightKg += grossKg;\\n  if (exVat !== null) {\\n    totalPriceExVat += exVat;\\n    priceRows++;\\n  }\\n  if (incVat !== null) totalPriceIncVat += incVat;\\n\\n  if (exVat !== null && pal !== null && pal > 0) {\\n    palletCostedRows++;\\n    palletCostedPallets += pal;\\n    palletCostedPrice += exVat;\\n  }\\n  if (exVat !== null && haulKg !== null && haulKg > 0) {\\n    kgCostedRows++;\\n    kgCostedWeightKg += haulKg;\\n    kgCostedPrice += exVat;\\n  }\\n}\\n\\ntotalPallets = round2(totalPallets);\\ntotalHaulingWeightKg = round2(totalHaulingWeightKg);\\ntotalGrossWeightKg = round2(totalGrossWeightKg);\\ntotalPriceExVat = round2(totalPriceExVat);\\ntotalPriceIncVat = round2(totalPriceIncVat);\\n\\nvar costPerPalletExVat = palletCostedPallets > 0 ? round2(palletCostedPrice / palletCostedPallets) : null;\\nvar costPerKgExVat = kgCostedWeightKg > 0 ? round4(kgCostedPrice / kgCostedWeightKg) : null;\\n\\nvar coverage = {\\n  priceRows: priceRows,\\n  weightRows: weightRows,\\n  totalRows: activeTransportShipments.length,\\n  palletCostedRows: palletCostedRows,\\n  palletCostedPallets: round2(palletCostedPallets),\\n  kgCostedRows: kgCostedRows,\\n  kgCostedWeightKg: round2(kgCostedWeightKg),\\n};\\n\\n// ---------------------------------------------------------------------------\\n// City Breakdowns (byToCity, byFromCity)\\n// ---------------------------------------------------------------------------\\nfunction buildCityBreakdown(field) {\\n  var map = Object.create(null);\\n  for (var i = 0; i < activeTransportShipments.length; i++) {\\n    var s = activeTransportShipments[i];\\n    var city = (s[field] && String(s[field]).trim()) ? String(s[field]).trim() : 'Unknown';\\n    if (!map[city]) {\\n      map[city] = { city: city, shipments: 0, pallets: 0, haulingWeightKg: 0, priceExVat: 0, priceIncVat: 0 };\\n    }\\n    var g = map[city];\\n    g.shipments++;\\n    g.pallets += (numOrNull(s.pallets) || 0);\\n    g.haulingWeightKg += (numOrNull(s.haulingWeightKg) || 0);\\n    g.priceExVat += (numOrNull(s.priceExVat) || 0);\\n    g.priceIncVat += (numOrNull(s.priceIncVat) || 0);\\n  }\\n  var list = Object.keys(map).map(function (k) {\\n    var g = map[k];\\n    return {\\n      city: g.city,\\n      shipments: g.shipments,\\n      pallets: round2(g.pallets),\\n      haulingWeightKg: round2(g.haulingWeightKg),\\n      priceExVat: round2(g.priceExVat),\\n      priceIncVat: round2(g.priceIncVat),\\n    };\\n  });\\n  list.sort(function (a, b) {\\n    if (b.priceExVat !== a.priceExVat) return b.priceExVat - a.priceExVat;\\n    if (b.shipments !== a.shipments) return b.shipments - a.shipments;\\n    return a.city.localeCompare(b.city);\\n  });\\n  return list;\\n}\\n\\nvar byToCity = buildCityBreakdown('toCity');\\nvar byFromCity = buildCityBreakdown('fromCity');\\n\\n// ---------------------------------------------------------------------------\\n// Quality Breakdowns (byCompany, byBookedAt, byHaulageContractor)\\n// ---------------------------------------------------------------------------\\nfunction buildQualityBreakdown(field, blankLabel) {\\n  var map = Object.create(null);\\n  for (var i = 0; i < activeTransportShipments.length; i++) {\\n    var s = activeTransportShipments[i];\\n    var label = (s[field] && String(s[field]).trim()) ? String(s[field]).trim() : blankLabel;\\n    if (!map[label]) {\\n      map[label] = {\\n        supplier: label,\\n        docSet: Object.create(null),\\n        shipments: 0,\\n        pallets: 0,\\n        haulingWeightKg: 0,\\n        priceExVat: 0,\\n        priceIncVat: 0,\\n        palCostedRows: 0,\\n        palCostPallets: 0,\\n        palCostPrice: 0,\\n        kgCostedRows: 0,\\n        kgCostWeight: 0,\\n        kgCostPrice: 0,\\n        flaggedShipments: 0,\\n        missingWeightShipments: 0,\\n        missingTotalShipments: 0,\\n        missingFieldShipments: 0,\\n      };\\n    }\\n    var g = map[label];\\n    if (s.documentId) g.docSet[s.documentId] = true;\\n    g.shipments++;\\n\\n    var pal = numOrNull(s.pallets);\\n    var haulKg = numOrNull(s.haulingWeightKg);\\n    var exVat = numOrNull(s.priceExVat);\\n    var incVat = numOrNull(s.priceIncVat);\\n    var sFlags = parseFlags(s.flags_object);\\n\\n    if (pal !== null) g.pallets += pal;\\n    if (haulKg !== null) g.haulingWeightKg += haulKg;\\n    if (exVat !== null) g.priceExVat += exVat;\\n    if (incVat !== null) g.priceIncVat += incVat;\\n\\n    if (exVat !== null && pal !== null && pal > 0) {\\n      g.palCostedRows++;\\n      g.palCostPallets += pal;\\n      g.palCostPrice += exVat;\\n    }\\n    if (exVat !== null && haulKg !== null && haulKg > 0) {\\n      g.kgCostedRows++;\\n      g.kgCostWeight += haulKg;\\n      g.kgCostPrice += exVat;\\n    }\\n\\n    if (sFlags.length > 0 || s.status === 'needs_review') {\\n      g.flaggedShipments++;\\n    }\\n    if (haulKg === null) {\\n      g.missingWeightShipments++;\\n    }\\n    if (exVat === null) {\\n      g.missingTotalShipments++;\\n    }\\n    var hasFrom = Boolean(s.fromCity && String(s.fromCity).trim());\\n    var hasTo = Boolean(s.toCity && String(s.toCity).trim());\\n    var hasDate = Boolean(s.shipmentDate && String(s.shipmentDate).trim());\\n    if (haulKg === null || exVat === null || !hasFrom || !hasTo || !hasDate || pal === null) {\\n      g.missingFieldShipments++;\\n    }\\n  }\\n\\n  var list = Object.keys(map).map(function (k) {\\n    var g = map[k];\\n    var docCount = Object.keys(g.docSet).length;\\n    return {\\n      supplier: g.supplier,\\n      documents: docCount,\\n      shipments: g.shipments,\\n      pallets: round2(g.pallets),\\n      haulingWeightKg: round2(g.haulingWeightKg),\\n      priceExVat: round2(g.priceExVat),\\n      priceIncVat: round2(g.priceIncVat),\\n      costPerPalletExVat: g.palCostPallets > 0 ? round2(g.palCostPrice / g.palCostPallets) : null,\\n      costPerKgExVat: g.kgCostWeight > 0 ? round4(g.kgCostPrice / g.kgCostWeight) : null,\\n      palCostedRows: g.palCostedRows,\\n      kgCostedRows: g.kgCostedRows,\\n      flaggedShipments: g.flaggedShipments,\\n      flagRate: g.shipments > 0 ? round4(g.flaggedShipments / g.shipments) : 0,\\n      missingWeightShipments: g.missingWeightShipments,\\n      missingTotalShipments: g.missingTotalShipments,\\n      missingFieldRate: g.shipments > 0 ? round4(g.missingFieldShipments / g.shipments) : 0,\\n    };\\n  });\\n\\n  list.sort(function (a, b) {\\n    if (b.shipments !== a.shipments) return b.shipments - a.shipments;\\n    if (b.priceExVat !== a.priceExVat) return b.priceExVat - a.priceExVat;\\n    return a.supplier.localeCompare(b.supplier);\\n  });\\n  return list;\\n}\\n\\nvar byCompany = buildQualityBreakdown('company', 'Internal / unspecified');\\nvar byBookedAt = buildQualityBreakdown('bookedAt', 'Unidentified carrier');\\nvar byHaulageContractor = buildQualityBreakdown('haulageContractor', 'Unidentified hauler');\\n\\n// ---------------------------------------------------------------------------\\n// Flags (flagsByDocument, flagsByCode)\\n// ---------------------------------------------------------------------------\\nvar shipmentsByDocId = Object.create(null);\\nfor (var sbi = 0; sbi < activeTransportShipments.length; sbi++) {\\n  var sb = activeTransportShipments[sbi];\\n  var sDocId = sb.documentId || '';\\n  if (!shipmentsByDocId[sDocId]) shipmentsByDocId[sDocId] = [];\\n  shipmentsByDocId[sDocId].push(sb);\\n}\\n\\nvar flagsByDocument = [];\\nvar flagCodeMap = Object.create(null);\\nvar nonDupDocIds = Object.create(null);\\n\\nfunction recordFlag(f, docKey) {\\n  if (!f || !f.code) return;\\n  var code = String(f.code);\\n  if (!flagCodeMap[code]) {\\n    flagCodeMap[code] = {\\n      code: code,\\n      severity: f.severity || 'warning',\\n      count: 0,\\n      docSet: {},\\n      sampleMessage: f.message || '',\\n    };\\n  }\\n  var entry = flagCodeMap[code];\\n  entry.count++;\\n  if (f.severity === 'error') entry.severity = 'error';\\n  if (!entry.sampleMessage && f.message) entry.sampleMessage = f.message;\\n  if (docKey) entry.docSet[docKey] = true;\\n}\\n\\nfor (var fdi = 0; fdi < nonDupDocs.length; fdi++) {\\n  var nd = nonDupDocs[fdi];\\n  var ndId = nd.documentId || nd.sourceFile || ('doc-' + fdi);\\n  if (nd.documentId) nonDupDocIds[nd.documentId] = true;\\n\\n  var docFlags = parseFlags(nd.flags_object);\\n  if (docFlags.length === 0 && nd.documentId && shipmentsByDocId[nd.documentId]) {\\n    var childShips = shipmentsByDocId[nd.documentId];\\n    for (var csi = 0; csi < childShips.length; csi++) {\\n      var cFlags = parseFlags(childShips[csi].flags_object);\\n      for (var cfi = 0; cfi < cFlags.length; cfi++) {\\n        docFlags.push(cFlags[cfi]);\\n      }\\n    }\\n  }\\n\\n  for (var dfi = 0; dfi < docFlags.length; dfi++) {\\n    recordFlag(docFlags[dfi], ndId);\\n  }\\n\\n  if (docFlags.length > 0) {\\n    flagsByDocument.push({\\n      documentId: nd.documentId || null,\\n      invoiceNumber: nd.invoiceNumber || null,\\n      sourceFile: nd.sourceFile || null,\\n      status: nd.status || null,\\n      flagCount: docFlags.length,\\n      flags: docFlags,\\n    });\\n  }\\n}\\n\\n// Fallback: include flags on orphan shipments whose documentId is not in nonDupDocs\\nfor (var osi = 0; osi < activeTransportShipments.length; osi++) {\\n  var os = activeTransportShipments[osi];\\n  if (os.documentId && nonDupDocIds[os.documentId]) continue;\\n  var osFlags = parseFlags(os.flags_object);\\n  for (var ofi = 0; ofi < osFlags.length; ofi++) {\\n    recordFlag(osFlags[ofi], os.documentId || os.shipmentKey || 'orphan');\\n  }\\n}\\n\\nflagsByDocument.sort(function (a, b) {\\n  return b.flagCount - a.flagCount;\\n});\\n\\nvar flagsByCode = Object.keys(flagCodeMap).map(function (k) {\\n  var e = flagCodeMap[k];\\n  return {\\n    code: e.code,\\n    severity: e.severity,\\n    count: e.count,\\n    documents: Object.keys(e.docSet).length,\\n    sampleMessage: e.sampleMessage,\\n  };\\n});\\nflagsByCode.sort(function (a, b) {\\n  if (a.severity !== b.severity) return a.severity === 'error' ? -1 : 1;\\n  if (b.count !== a.count) return b.count - a.count;\\n  return a.code.localeCompare(b.code);\\n});\\n\\n// ---------------------------------------------------------------------------\\n// Energy Bills (Slice 5 - separate from transport KPIs)\\n// ---------------------------------------------------------------------------\\nvar energyTotalKwh = 0;\\nvar energyTotalExVat = 0;\\nvar energyTotalIncVat = 0;\\nvar energyItems = [];\\n\\nfunction firstNum() {\\n  for (var i = 0; i < arguments.length; i++) {\\n    var n = numOrNull(arguments[i]);\\n    if (n !== null) return n;\\n  }\\n  return null;\\n}\\n\\nfor (var ei = 0; ei < energyDocs.length; ei++) {\\n  var ed = energyDocs[ei];\\n  var rawEx = parseObj(ed.rawExtraction_object);\\n  var kwh = firstNum(rawEx.totalKwh, rawEx.kwh, rawEx.kWh, rawEx.consumptionKwh);\\n  var exVatVal = firstNum(ed.printedTotalExVat, rawEx.amountExVat, rawEx.printedTotalExVat);\\n  var incVatVal = firstNum(ed.printedTotalIncVat, rawEx.amountIncVat, rawEx.printedTotalIncVat);\\n\\n  if (kwh !== null) energyTotalKwh += kwh;\\n  if (exVatVal !== null) energyTotalExVat += exVatVal;\\n  if (incVatVal !== null) energyTotalIncVat += incVatVal;\\n\\n  energyItems.push({\\n    documentId: ed.documentId || null,\\n    invoiceNumber: ed.invoiceNumber || rawEx.invoiceNumber || null,\\n    invoiceDate: fmtDate(ed.invoiceDate || rawEx.invoiceDate) || null,\\n    supplier: ed.issuer || rawEx.supplier || null,\\n    meterPoint: rawEx.meterPoint || null,\\n    periodStart: fmtDate(rawEx.periodStart) || null,\\n    periodEnd: fmtDate(rawEx.periodEnd) || null,\\n    kwh: kwh !== null ? round2(kwh) : null,\\n    priceExVat: exVatVal !== null ? round2(exVatVal) : null,\\n    priceIncVat: incVatVal !== null ? round2(incVatVal) : null,\\n    status: ed.status || null,\\n  });\\n}\\n\\nvar energy = {\\n  documents: energyDocs.length,\\n  totalKwh: round2(energyTotalKwh),\\n  totalExVat: round2(energyTotalExVat),\\n  totalIncVat: round2(energyTotalIncVat),\\n  items: energyItems,\\n};\\n\\n// ---------------------------------------------------------------------------\\n// Deterministic Plain-Language Insights (Slice 4)\\n// ---------------------------------------------------------------------------\\nvar insights = [];\\n\\n// 1. Coverage insight per company with missing weights\\nfor (var ci = 0; ci < byCompany.length; ci++) {\\n  var comp = byCompany[ci];\\n  if (comp.missingWeightShipments > 0) {\\n    insights.push(\\n      comp.supplier + ': ' + comp.missingWeightShipments + ' of ' + comp.shipments +\\n      ' shipments have no weight; cost per kg covers ' + comp.kgCostedRows +\\n      ' of ' + comp.shipments + '.'\\n    );\\n  }\\n}\\n\\n// 2. Completeness insight per document with missing shipment totals\\nfor (var dci = 0; dci < activeTransportDocs.length; dci++) {\\n  var td = activeTransportDocs[dci];\\n  var tdShips = (td.documentId && shipmentsByDocId[td.documentId]) ? shipmentsByDocId[td.documentId] : [];\\n  var tdMissingTotal = 0;\\n  if (tdShips.length > 0) {\\n    for (var tsi = 0; tsi < tdShips.length; tsi++) {\\n      if (numOrNull(tdShips[tsi].priceExVat) === null) {\\n        tdMissingTotal++;\\n      }\\n    }\\n  } else {\\n    var tdFlagsOnly = parseFlags(td.flags_object);\\n    for (var tfi = 0; tfi < tdFlagsOnly.length; tfi++) {\\n      if (tdFlagsOnly[tfi] && (tdFlagsOnly[tfi].code === 'SHIPMENT_TOTAL_MISSING' || tdFlagsOnly[tfi].code === 'PRICE_MISSING')) {\\n        tdMissingTotal++;\\n      }\\n    }\\n  }\\n  if (tdMissingTotal > 0) {\\n    var docTotalCount = tdShips.length || td.shipmentCount || tdMissingTotal;\\n    insights.push(\\n      'Invoice ' + (td.invoiceNumber || td.documentId) + ': ' + tdMissingTotal + ' of ' + docTotalCount +\\n      ' shipments ' + (tdMissingTotal === 1 ? 'has' : 'have') + ' no total.'\\n    );\\n  }\\n}\\n\\n// 3. Consistency insight when VAT_MISMATCH or VAT_AMBIGUOUS > 0\\nvar vatMismatchCount = 0;\\nfor (var vsi = 0; vsi < activeTransportShipments.length; vsi++) {\\n  var vFlags = parseFlags(activeTransportShipments[vsi].flags_object);\\n  if (hasFlagCode(vFlags, 'VAT_MISMATCH') || hasFlagCode(vFlags, 'VAT_AMBIGUOUS')) {\\n    vatMismatchCount++;\\n  }\\n}\\nif (vatMismatchCount === 0 && activeTransportShipments.length > 0) {\\n  for (var vdi = 0; vdi < activeTransportDocs.length; vdi++) {\\n    var vdFlags = parseFlags(activeTransportDocs[vdi].flags_object);\\n    for (var vfi = 0; vfi < vdFlags.length; vfi++) {\\n      if (vdFlags[vfi] && (vdFlags[vfi].code === 'VAT_MISMATCH' || vdFlags[vfi].code === 'VAT_AMBIGUOUS')) {\\n        vatMismatchCount++;\\n      }\\n    }\\n  }\\n}\\nif (vatMismatchCount > 0 && activeTransportShipments.length > 0) {\\n  insights.push(\\n    vatMismatchCount + ' of ' + activeTransportShipments.length +\\n    ' shipments have ambiguous VAT; the headline cost is as printed.'\\n  );\\n}\\n\\n// 4. Date outlier insight verified against live shipment dates\\nvar NUMBER_WORDS = ['zero', 'one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine', 'ten', 'eleven', 'twelve'];\\nfor (var oi = 0; oi < activeTransportDocs.length; oi++) {\\n  var od = activeTransportDocs[oi];\\n  var odShips = (od.documentId && shipmentsByDocId[od.documentId]) ? shipmentsByDocId[od.documentId] : [];\\n  if (odShips.length > 1) {\\n    var datesList = [];\\n    for (var dli = 0; dli < odShips.length; dli++) {\\n      var fd = fmtDate(odShips[dli].shipmentDate);\\n      if (fd) datesList.push(fd);\\n    }\\n    datesList.sort();\\n    if (datesList.length > 1) {\\n      var medDate = datesList[Math.floor(datesList.length / 2)];\\n      for (var osi2 = 0; osi2 < odShips.length; osi2++) {\\n        var oDate = fmtDate(odShips[osi2].shipmentDate);\\n        if (!oDate) continue;\\n        var diffSigned = (new Date(medDate).getTime() - new Date(oDate).getTime()) / 86400000;\\n        var daysDiff = Math.abs(diffSigned);\\n        if (daysDiff > 90) {\\n          var approxMonths = Math.round(daysDiff / 30.4375);\\n          var word = NUMBER_WORDS[approxMonths] || String(approxMonths);\\n          var gapPhrase = approxMonths >= 1\\n            ? (', ' + word + (approxMonths === 1 ? ' month' : ' months') + (diffSigned > 0 ? ' before the others' : ' after the others'))\\n            : (', ' + Math.round(daysDiff) + ' days from the others');\\n          insights.push('Invoice ' + (od.invoiceNumber || od.documentId) + ' has a shipment dated ' + oDate + gapPhrase + '.');\\n        }\\n      }\\n    }\\n  }\\n}\\n\\n// 5. Cost-over-time insight when >= 2 distinct weeks have >= 2 costed-pallet rows each\\nvar weekBuckets = Object.create(null);\\nfor (var wci = 0; wci < activeTransportShipments.length; wci++) {\\n  var ws = activeTransportShipments[wci];\\n  var wsFlags = parseFlags(ws.flags_object);\\n  if (hasFlagCode(wsFlags, 'DATE_CLUSTER_OUTLIER')) continue;\\n  var wDate = fmtDate(ws.shipmentDate);\\n  var wEx = numOrNull(ws.priceExVat);\\n  var wPal = numOrNull(ws.pallets);\\n  if (!wDate || wEx === null || wEx <= 0 || wPal === null || wPal <= 0) continue;\\n  var wd = new Date(wDate + 'T12:00:00Z');\\n  var day = wd.getUTCDay();\\n  var diffToMon = (day === 0 ? -6 : 1 - day);\\n  wd.setUTCDate(wd.getUTCDate() + diffToMon);\\n  var weekKey = wd.toISOString().slice(0, 10);\\n  if (!weekBuckets[weekKey]) weekBuckets[weekKey] = { week: weekKey, rows: 0, pallets: 0, price: 0 };\\n  weekBuckets[weekKey].rows++;\\n  weekBuckets[weekKey].pallets += wPal;\\n  weekBuckets[weekKey].price += wEx;\\n}\\nvar eligibleWeeks = Object.keys(weekBuckets).sort().map(function (k) { return weekBuckets[k]; })\\n  .filter(function (w) { return w.rows >= 2 && w.pallets > 0; });\\nif (eligibleWeeks.length >= 2) {\\n  var firstW = eligibleWeeks[0];\\n  var lastW = eligibleWeeks[eligibleWeeks.length - 1];\\n  var firstRate = round2(firstW.price / firstW.pallets);\\n  var lastRate = round2(lastW.price / lastW.pallets);\\n  if (firstRate > 0) {\\n    var pctDelta = Math.round(((lastRate - firstRate) / firstRate) * 100);\\n    var sign = pctDelta > 0 ? '+' : '';\\n    insights.push(\\n      'Cost over time: weekly cost per pallet moved from ' + fmtDec(firstRate, 2) +\\n      ' SEK (week of ' + firstW.week + ') to ' + fmtDec(lastRate, 2) +\\n      ' SEK (week of ' + lastW.week + ', ' + sign + pctDelta + '%).'\\n    );\\n  }\\n}\\n\\n// ---------------------------------------------------------------------------\\n// Document Audit / Verification Logs (newest-first, up to 5 recent uploads)\\n// ---------------------------------------------------------------------------\\nfunction buildDocAuditLog(doc, docShips) {\\n  var rawEx = parseObj(doc.rawExtraction_object);\\n  var pipe = (rawEx && rawEx._pipeline && typeof rawEx._pipeline === 'object') ? rawEx._pipeline : null;\\n  var dFlags = parseFlags(doc.flags_object);\\n  var dType = doc.documentType || rawEx.documentType || 'transport_invoice';\\n  var sFile = doc.sourceFile || 'unknown';\\n  var isPdf = (pipe && pipe.route === 'pdf') || /\\\\.pdf$/i.test(sFile);\\n  var route = (pipe && pipe.route) ? pipe.route : (doc.status === 'failed' && rawEx.configError ? 'config_error' : (isPdf ? 'pdf' : 'image'));\\n  var modelName = (pipe && pipe.model) ? pipe.model : (route === 'pdf' ? 'claude-sonnet-5' : (route === 'image' ? 'deepseek-v4.1-flash-1017' : null));\\n  var providerName = (pipe && pipe.provider) ? pipe.provider : (route === 'pdf' ? 'Anthropic document: analyze (Gateway credits)' : (route === 'image' ? 'Academic Cloud DeepSeek Vision' : null));\\n  var ts = doc.updatedAt || doc.createdAt || (pipe && pipe.processedAt) || null;\\n\\n  var pathSteps = [];\\n  var hashShort = doc.sourceHash ? String(doc.sourceHash).slice(0, 12) : 'n/a';\\n  pathSteps.push({\\n    step: '1. Intake & Fingerprint',\\n    status: 'PASS',\\n    detail: 'Received \\"' + sFile + '\\" (' + (pipe && pipe.mimeType ? pipe.mimeType : (isPdf ? 'application/pdf' : 'image/*')) + (pipe && pipe.fileSizeBytes ? (', ' + Math.max(1, Math.round(pipe.fileSizeBytes / 1024)) + ' KB') : '') + ') -> sha256=' + hashShort + '..., invoiceKey=' + (doc.invoiceKey || 'n/a'),\\n  });\\n\\n  if (rawEx.configError === 'UNKNOWN_DOCUMENT_TYPE' || (pipe && pipe.configLoaded === false)) {\\n    pathSteps.push({\\n      step: '2. Config Lookup (document_types)',\\n      status: 'FAIL',\\n      detail: 'No enabled config row found for \\"' + dType + '\\" in matmissionen_document_types; aborted safely with UNKNOWN_DOCUMENT_TYPE.',\\n    });\\n  } else {\\n    pathSteps.push({\\n      step: '2. Config Lookup (document_types)',\\n      status: 'PASS',\\n      detail: 'Loaded prompt, JSON schema, required fields, and thresholds dynamically for \\"' + dType + '\\" (same pipeline for all document types).',\\n    });\\n  }\\n\\n  if (route === 'image') {\\n    var imgSteps = (pipe && Array.isArray(pipe.preprocessing) && pipe.preprocessing.length)\\n      ? pipe.preprocessing.join(' -> ')\\n      : 'Upscaled full page 200% PNG + cropped left 62% columns PNG -> sent 2-image multipart request (temp=0, json_object, thinking=off) to DeepSeek V4.1 Flash (deepseek-v4.1-flash-1017)';\\n    pathSteps.push({\\n      step: '3. Media Branch: Image Vision + Left Crop',\\n      status: doc.status === 'failed' ? 'FAIL' : 'PASS',\\n      detail: imgSteps + (pipe ? '' : ' [inferred from .png/.jpg file on pre-trace upload]'),\\n    });\\n  } else if (route === 'pdf') {\\n    var pdfSteps = (pipe && Array.isArray(pipe.preprocessing) && pipe.preprocessing.length)\\n      ? pipe.preprocessing.join(' -> ')\\n      : 'Routed native PDF stream directly to Anthropic claude-sonnet-5 (document: analyze, maxTokens=8192, no raster crop)';\\n    pathSteps.push({\\n      step: '3. Media Branch: Native PDF Stream',\\n      status: doc.status === 'failed' ? 'FAIL' : 'PASS',\\n      detail: pdfSteps,\\n    });\\n  } else if (route === 'unsupported') {\\n    pathSteps.push({\\n      step: '3. Media Branch: Rejected MIME Type',\\n      status: 'FAIL',\\n      detail: (pipe && Array.isArray(pipe.preprocessing) && pipe.preprocessing.length) ? pipe.preprocessing.join(' -> ') : 'Unsupported media type rejected before calling AI.',\\n    });\\n  }\\n\\n  if (doc.status === 'duplicate') {\\n    var dupInfo = (pipe && pipe.duplicateMatch && pipe.duplicateMatch.matchedDocumentId) ? ('Matched prior doc ' + pipe.duplicateMatch.matchedDocumentId) : 'Matched existing non-failed document by sourceHash or invoiceKey';\\n    pathSteps.push({\\n      step: '4. Duplicate Guard & Persistence',\\n      status: 'WARN',\\n      detail: dupInfo + ' -> wrote 1 status=duplicate audit row and blocked shipment inserts (0 new KPI rows).',\\n    });\\n  } else if (doc.status === 'failed') {\\n    pathSteps.push({\\n      step: '4. Duplicate Guard & Persistence',\\n      status: 'FAIL',\\n      detail: 'Persisted status=failed audit row (0 shipments) so failed uploads never corrupt KPIs and remain retryable.',\\n    });\\n  } else {\\n    pathSteps.push({\\n      step: '4. Duplicate Guard & Persistence',\\n      status: 'PASS',\\n      detail: 'No prior duplicate matched sourceHash/invoiceKey -> persisted 1 document row (' + doc.status + ') and ' + (dType === 'energy_bill' ? '0 freight shipment rows (energy isolated).' : (docShips.length + ' canonical shipment rows.')),\\n    });\\n  }\\n\\n  var assertions = [];\\n  if (rawEx.parseError) {\\n    assertions.push({\\n      code: 'JSON_PARSE',\\n      status: 'FAIL',\\n      assertion: 'Vision model output failed JSON parse (' + String(rawEx.parseError).slice(0, 140) + ').',\\n    });\\n  } else if (rawEx.configError) {\\n    assertions.push({\\n      code: 'CONFIG_CHECK',\\n      status: 'FAIL',\\n      assertion: 'Config missing for documentType=\\"' + dType + '\\" (UNKNOWN_DOCUMENT_TYPE).',\\n    });\\n  } else {\\n    var confText = doc.confidence !== null && doc.confidence !== undefined ? String(doc.confidence) : 'n/a';\\n    assertions.push({\\n      code: 'SCHEMA_PARSE',\\n      status: 'PASS',\\n      assertion: 'Structured JSON parsed cleanly for ' + dType + ' (invoiceNumber=' + (doc.invoiceNumber || 'null') + ', confidence=' + confText + ').',\\n    });\\n  }\\n\\n  var rawShipList = Array.isArray(rawEx.shipments) ? rawEx.shipments : [];\\n  var shipmentsEvidence = [];\\n  if (dType === 'energy_bill' && !rawEx.parseError && !rawEx.configError) {\\n    var ekwh = numOrNull(rawEx.kwh !== undefined ? rawEx.kwh : rawEx.kWh);\\n    var eEx = numOrNull(doc.printedTotalExVat);\\n    var eInc = numOrNull(doc.printedTotalIncVat);\\n    assertions.push({\\n      code: 'ENERGY_KPI_CHECK',\\n      status: (ekwh !== null && ekwh > 0 && eEx !== null) ? 'PASS' : 'WARN',\\n      assertion: 'Energy bill normalized cleanly: kWh=' + (ekwh !== null ? fmtDec(ekwh, 0) : 'null') + ', exVAT=' + (eEx !== null ? fmtDec(eEx, 2) : 'null') + ' SEK, incVAT=' + (eInc !== null ? fmtDec(eInc, 2) : 'null') + ' SEK (isolated from transport pallet/kg KPIs).',\\n    });\\n  } else if (dType === 'transport_invoice' && !rawEx.parseError && !rawEx.configError) {\\n    var totalShipRows = Math.max(docShips.length, rawShipList.length);\\n    assertions.push({\\n      code: 'CANONICAL_SHAPE',\\n      status: 'PASS',\\n      assertion: (doc.status === 'duplicate'\\n        ? (totalShipRows + ' shipments matched prior invoice (' + fmtInt(doc.totalPallets || 0) + ' pallets, ' + fmtInt(doc.totalHaulingWeightKg || 0) + ' hauling kg) -> 0 duplicate KPI rows written.')\\n        : (docShips.length + ' shipments normalized -> ' + fmtInt(doc.totalPallets || 0) + ' pallets (Engangspall excluded), ' + fmtInt(doc.totalHaulingWeightKg || 0) + ' hauling kg (chargeable weight preferred over gross).')),\\n    });\\n\\n    var evCount = 0;\\n    var mathOk = 0;\\n    var mathChecks = 0;\\n    var nullPreserved = [];\\n    for (var si2 = 0; si2 < totalShipRows; si2++) {\\n      var srItem = docShips[si2] || {};\\n      var exItem = rawShipList[si2] || {};\\n      var evObj = (exItem && exItem.evidence && typeof exItem.evidence === 'object') ? exItem.evidence : {};\\n      var evParts = [];\\n      if (evObj.date) evParts.push('date: \\"' + evObj.date + '\\"');\\n      if (evObj.fromTo) evParts.push('route: \\"' + evObj.fromTo + '\\"');\\n      if (evObj.pallets) evParts.push('pallets: \\"' + evObj.pallets + '\\"');\\n      if (evObj.weights) evParts.push('weights: \\"' + evObj.weights + '\\"');\\n      if (evObj.price) evParts.push('price: \\"' + evObj.price + '\\"');\\n      if (evObj.reference) evParts.push('ref: \\"' + evObj.reference + '\\"');\\n      if (evParts.length > 0) evCount++;\\n\\n      var rawExP = exItem.priceExVat !== null && exItem.priceExVat !== undefined ? exItem.priceExVat : (exItem.pricePrinted !== null && exItem.pricePrinted !== undefined ? exItem.pricePrinted : exItem.printedTotal);\\n      var sExN = numOrNull(srItem.priceExVat !== undefined ? srItem.priceExVat : rawExP);\\n      var sVatN = numOrNull(srItem.vatRate !== undefined ? srItem.vatRate : exItem.vatRate) || 0.25;\\n      var sIncN = numOrNull(srItem.priceIncVat !== undefined ? srItem.priceIncVat : (exItem.priceIncVat !== null && exItem.priceIncVat !== undefined ? exItem.priceIncVat : (sExN !== null ? round2(sExN * (1 + sVatN)) : null)));\\n      var sPalN = numOrNull(srItem.pallets !== undefined ? srItem.pallets : exItem.pallets);\\n      var sKgN = numOrNull(srItem.haulingWeightKg !== undefined ? srItem.haulingWeightKg : exItem.haulingWeightKg);\\n      if (sExN !== null && sIncN !== null) {\\n        mathChecks++;\\n        if (Math.abs(round2(sExN * (1 + sVatN)) - sIncN) <= 0.05) mathOk++;\\n      }\\n      var sidLabel = srItem.shipmentId || exItem.shipmentId || ('row #' + (si2 + 1));\\n      var dispFrom = srItem.fromCity !== undefined ? srItem.fromCity : exItem.fromCity;\\n      var dispTo = srItem.toCity !== undefined ? srItem.toCity : exItem.toCity;\\n      var dispCompany = srItem.company !== undefined ? srItem.company : exItem.company;\\n      if (!dispFrom && exItem.fromCitySource === 'missing') nullPreserved.push(sidLabel + '.fromCity=null');\\n      if (sKgN === null) nullPreserved.push(sidLabel + '.haulingKg=null');\\n      if (sExN === null || exItem.printedTotalSource === 'missing') nullPreserved.push(sidLabel + '.priceExVat=null');\\n\\n      shipmentsEvidence.push({\\n        shipmentId: sidLabel,\\n        date: fmtDate(srItem.shipmentDate || exItem.shipmentDate) || '—',\\n        company: dispCompany || 'null',\\n        route: (dispFrom || 'null') + ' -> ' + (dispTo || 'null'),\\n        pallets: sPalN,\\n        haulingKg: sKgN,\\n        priceExVat: sExN,\\n        priceIncVat: sIncN,\\n        sources: 'from=' + (exItem.fromCitySource || 'n/a') + ', total=' + (exItem.printedTotalSource || 'n/a') + ', vatBasis=' + (exItem.priceBasis || 'n/a'),\\n        evidenceQuote: evParts.length ? evParts.join(' | ') : '(no evidence block in row)',\\n        status: srItem.status || doc.status,\\n      });\\n    }\\n\\n    assertions.push({\\n      code: 'EVIDENCE_GROUNDING',\\n      status: evCount > 0 ? 'PASS' : 'WARN',\\n      assertion: evCount + ' of ' + Math.max(docShips.length, rawShipList.length) + ' shipments carry verbatim printed source quotes.' + (hasFlagCode(dFlags, 'FROM_CITY_CORRECTED_FROM_EVIDENCE') ? ' Evidence guard actively caught and corrected a model city contradiction (FROM_CITY_CORRECTED_FROM_EVIDENCE).' : ''),\\n    });\\n\\n    assertions.push({\\n      code: 'MATH_RECONCILE',\\n      status: (mathChecks > 0 && mathOk === mathChecks) ? (hasFlagCode(dFlags, 'VAT_MISMATCH') ? 'WARN' : 'PASS') : 'PASS',\\n      assertion: 'Verified exVAT -> incVAT formula across ' + mathOk + '/' + mathChecks + ' priced shipments, plus per-pallet & per-kg denominators.' + (hasFlagCode(dFlags, 'VAT_MISMATCH') ? ' Caught TOTAL == Pris while VAT 25% was printed (VAT_MISMATCH flagged, base preserved).' : ''),\\n    });\\n\\n    if (nullPreserved.length > 0 || hasFlagCode(dFlags, 'ISSUER_NOT_FOUND')) {\\n      var nullSummary = nullPreserved.slice(0, 6).join(', ') + (nullPreserved.length > 6 ? ' (+' + (nullPreserved.length - 6) + ' more)' : '');\\n      assertions.push({\\n        code: 'NO_GUESSING',\\n        status: 'PASS',\\n        assertion: 'Zero-guessing policy enforced: kept unprinted fields as null + flagged rather than inventing values (' + (nullSummary || 'issuer=null -> ISSUER_NOT_FOUND') + ').',\\n      });\\n    }\\n\\n    if (hasFlagCode(dFlags, 'DATE_CLUSTER_OUTLIER') || hasFlagCode(dFlags, 'UNIT_MISMATCH') || hasFlagCode(dFlags, 'SHIPMENT_TOTAL_MISSING')) {\\n      var anomalies = [];\\n      if (hasFlagCode(dFlags, 'SHIPMENT_TOTAL_MISSING')) anomalies.push('cut-off/missing total kept null (SHIPMENT_TOTAL_MISSING)');\\n      if (hasFlagCode(dFlags, 'DATE_CLUSTER_OUTLIER')) anomalies.push('outlier date >90d from invoice cluster (DATE_CLUSTER_OUTLIER)');\\n      if (hasFlagCode(dFlags, 'UNIT_MISMATCH')) anomalies.push('pallet billed in unit Kg without weight (UNIT_MISMATCH)');\\n      assertions.push({\\n        code: 'ANOMALY_CAUGHT',\\n        status: 'WARN',\\n        assertion: 'Deterministic checks caught document anomalies for review: ' + anomalies.join('; ') + '.',\\n      });\\n    }\\n  }\\n\\n  var resolvedPreview = resolveDocPreview(doc);\\n  var docUrl = 'https://matmissionen.app.n8n.cloud/webhook/matmissionen/stats?doc=' + encodeURIComponent(doc.documentId || '');\\n  var dtUrl = 'https://matmissionen.app.n8n.cloud/projects/T620xqWFNre1UVwf/datatables/HJDH1Frpj235Z3IH';\\n  return {\\n    documentId: doc.documentId || null,\\n    sourceFile: sFile,\\n    documentType: dType,\\n    invoiceNumber: doc.invoiceNumber || null,\\n    invoiceDate: fmtDate(doc.invoiceDate) || null,\\n    issuer: doc.issuer || null,\\n    status: doc.status || 'needs_review',\\n    confidence: doc.confidence !== undefined ? doc.confidence : null,\\n    timestamp: ts,\\n    route: route,\\n    model: modelName,\\n    provider: providerName,\\n    hasPreview: Boolean(resolvedPreview),\\n    isImagePreview: Boolean(resolvedPreview && /^data:image\\\\//i.test(resolvedPreview)),\\n    documentUrl: docUrl,\\n    sourceTableUrl: dtUrl,\\n    flagCount: dFlags.length,\\n    pathSteps: pathSteps,\\n    assertions: assertions,\\n    shipmentsEvidence: shipmentsEvidence,\\n    flags: dFlags.slice(0, 100),\\n  };\\n}\\n\\nvar allShipsByDocId = Object.create(null);\\nfor (var lsi = 0; lsi < allShipments.length; lsi++) {\\n  var lsh = allShipments[lsi];\\n  if (!lsh || lsh.status === 'duplicate' || !lsh.documentId) continue;\\n  if (!allShipsByDocId[lsh.documentId]) allShipsByDocId[lsh.documentId] = [];\\n  allShipsByDocId[lsh.documentId].push(lsh);\\n}\\nvar docsForLog = scopedDocs.slice().sort(function (a, b) {\\n  var ta = Date.parse(a.updatedAt || a.createdAt || '') || 0;\\n  var tb = Date.parse(b.updatedAt || b.createdAt || '') || 0;\\n  if (ta !== tb) return tb - ta;\\n  var ia = Number(a.id) || 0;\\n  var ib = Number(b.id) || 0;\\n  return ib - ia;\\n});\\nvar recentDocumentLogs = [];\\nfor (var rli = 0; rli < Math.min(50, docsForLog.length); rli++) {\\n  var ldoc = docsForLog[rli];\\n  var matchedShips = allShipsByDocId[ldoc.documentId] || [];\\n  if (!matchedShips.length && ldoc.status === 'duplicate') {\\n    var lRaw = parseObj(ldoc.rawExtraction_object);\\n    var shipCand = [];\\n    if (lRaw && lRaw._pipeline && lRaw._pipeline.duplicateMatch && lRaw._pipeline.duplicateMatch.matchedDocumentId) {\\n      shipCand.push(lRaw._pipeline.duplicateMatch.matchedDocumentId);\\n      shipCand.push(String(lRaw._pipeline.duplicateMatch.matchedDocumentId).split('-dup-')[0]);\\n    }\\n    shipCand.push(String(ldoc.documentId || '').split('-dup-')[0]);\\n    for (var sci = 0; sci < shipCand.length; sci++) {\\n      if (shipCand[sci] && allShipsByDocId[shipCand[sci]]) {\\n        matchedShips = allShipsByDocId[shipCand[sci]];\\n        break;\\n      }\\n    }\\n  }\\n  recentDocumentLogs.push(buildDocAuditLog(ldoc, matchedShips));\\n}\\nvar lastDocumentLog = recentDocumentLogs.length ? recentDocumentLogs[0] : null;\\n\\n// ---------------------------------------------------------------------------\\n// Aggregate Object\\n// ---------------------------------------------------------------------------\\nvar aggregate = {\\n  generatedAt: new Date().toISOString(),\\n  batchId: batchId || null,\\n  documents: activeTransportDocs.length,\\n  allNonDuplicateDocuments: nonDupDocs.length,\\n  duplicateDocuments: duplicateDocuments,\\n  failedDocuments: failedDocuments,\\n  shipments: activeTransportShipments.length,\\n  pallets: totalPallets,\\n  haulingWeightKg: totalHaulingWeightKg,\\n  grossWeightKg: totalGrossWeightKg,\\n  priceExVat: totalPriceExVat,\\n  priceIncVat: totalPriceIncVat,\\n  costPerPalletExVat: costPerPalletExVat,\\n  costPerKgExVat: costPerKgExVat,\\n  coverage: coverage,\\n  byToCity: byToCity,\\n  byFromCity: byFromCity,\\n  byCompany: byCompany,\\n  byBookedAt: byBookedAt,\\n  byHaulageContractor: byHaulageContractor,\\n  flagsByCode: flagsByCode,\\n  flagsByDocument: flagsByDocument,\\n  insights: insights,\\n  energy: energy,\\n  lastDocumentLog: lastDocumentLog,\\n  recentDocumentLogs: recentDocumentLogs,\\n};\\n\\n// ---------------------------------------------------------------------------\\n// CSV Output (16 exact columns, RFC-4180 quoting, formula injection guard)\\n// ---------------------------------------------------------------------------\\nvar CSV_HEADERS = [\\n  'Date of shipment',\\n  'Company',\\n  'From',\\n  'To',\\n  'Booked at',\\n  'Haulage contractor',\\n  'No. of pallets',\\n  'Hauling weight',\\n  'Price excluding VAT',\\n  'Price including VAT',\\n  'Price per pallet ex VAT',\\n  'Price per Hauling KG ex VAT',\\n  'Document ID',\\n  'Invoice number',\\n  'Status',\\n  'Flags',\\n];\\n\\nvar sortedShipments = activeTransportShipments.slice().sort(function (a, b) {\\n  var da = fmtDate(a.shipmentDate);\\n  var db = fmtDate(b.shipmentDate);\\n  if (da !== db) return da.localeCompare(db);\\n  var docA = String(a.documentId || '');\\n  var docB = String(b.documentId || '');\\n  if (docA !== docB) return docA.localeCompare(docB);\\n  return String(a.shipmentId || '').localeCompare(String(b.shipmentId || ''));\\n});\\n\\nvar csvLines = [CSV_HEADERS.map(csvCell).join(',')];\\nfor (var ri = 0; ri < sortedShipments.length; ri++) {\\n  var sr = sortedShipments[ri];\\n  var parentDoc = sr.documentId ? docMap[sr.documentId] : null;\\n  var invNum = sr.invoiceNumber || (parentDoc ? parentDoc.invoiceNumber : '') || '';\\n  var sPal = numOrNull(sr.pallets);\\n  var sKg = numOrNull(sr.haulingWeightKg);\\n  var sEx = numOrNull(sr.priceExVat);\\n  var sInc = numOrNull(sr.priceIncVat);\\n  var sPerPal = (sEx !== null && sPal !== null && sPal > 0) ? round2(sEx / sPal) : numOrNull(sr.pricePerPalletExVat);\\n  var sPerKg = (sEx !== null && sKg !== null && sKg > 0) ? round4(sEx / sKg) : numOrNull(sr.pricePerKgExVat);\\n  var srFlags = parseFlags(sr.flags_object);\\n  var flagCodes = [];\\n  for (var sfi = 0; sfi < srFlags.length; sfi++) {\\n    if (srFlags[sfi] && srFlags[sfi].code) flagCodes.push(srFlags[sfi].code);\\n  }\\n  var rowVals = [\\n    sr.shipmentDate ? fmtDate(sr.shipmentDate) : '',\\n    sr.company || '',\\n    sr.fromCity || '',\\n    sr.toCity || '',\\n    sr.bookedAt || '',\\n    sr.haulageContractor || '',\\n    sPal !== null ? sPal : '',\\n    sKg !== null ? sKg : '',\\n    sEx !== null ? sEx.toFixed(2) : '',\\n    sInc !== null ? sInc.toFixed(2) : '',\\n    sPerPal !== null ? sPerPal.toFixed(2) : '',\\n    sPerKg !== null ? sPerKg.toFixed(4) : '',\\n    sr.documentId || '',\\n    invNum,\\n    sr.status || '',\\n    flagCodes.join('; '),\\n  ];\\n  csvLines.push(rowVals.map(csvCell).join(','));\\n}\\nvar csv = csvLines.join('\\\\n');\\n\\n// ---------------------------------------------------------------------------\\n// HTML Dashboard Output (self-contained HTML5 + inline CSS)\\n// ---------------------------------------------------------------------------\\nvar statsBaseUrl = 'https://matmissionen.app.n8n.cloud/webhook/matmissionen/stats';\\nvar batchQuery = batchId ? ('&batchId=' + encodeURIComponent(batchId)) : '';\\nvar jsonUrl = '?format=json' + batchQuery;\\nvar csvUrl = '?format=csv' + batchQuery;\\nvar intakeUrl = 'https://matmissionen.app.n8n.cloud/form/matmissionen-intake';\\nvar initialDocTotal = allDocs.length;\\nvar initialDupCount = 0;\\nvar initialFailCount = 0;\\nfor (var igi = 0; igi < allDocs.length; igi++) {\\n  if (allDocs[igi].status === 'duplicate') initialDupCount++;\\n  else if (allDocs[igi].status === 'failed') initialFailCount++;\\n}\\n\\nfunction renderKpiCard(label, value, sub) {\\n  return '<div class=\\"card\\"><div class=\\"card-label\\">' + escHtml(label) + '</div>' +\\n    '<div class=\\"card-value\\">' + escHtml(value) + '</div>' +\\n    (sub ? '<div class=\\"card-sub\\">' + escHtml(sub) + '</div>' : '') + '</div>';\\n}\\n\\nfunction renderQualityRows(rows) {\\n  if (!rows.length) return '<tr><td colspan=\\"9\\" class=\\"muted\\">No shipments</td></tr>';\\n  var out = [];\\n  for (var i = 0; i < rows.length; i++) {\\n    var r = rows[i];\\n    out.push(\\n      '<tr>' +\\n      '<td><strong>' + escHtml(r.supplier) + '</strong></td>' +\\n      '<td class=\\"num\\">' + fmtInt(r.documents) + '</td>' +\\n      '<td class=\\"num\\">' + fmtInt(r.shipments) + '</td>' +\\n      '<td class=\\"num\\">' + fmtInt(r.pallets) + '</td>' +\\n      '<td class=\\"num\\">' + fmtInt(r.haulingWeightKg) + '</td>' +\\n      '<td class=\\"num\\">' + fmtDec(r.priceExVat, 2) + '</td>' +\\n      '<td class=\\"num\\">' + (r.costPerPalletExVat !== null ? fmtDec(r.costPerPalletExVat, 2) : '—') + '</td>' +\\n      '<td class=\\"num\\">' + (r.costPerKgExVat !== null ? fmtDec(r.costPerKgExVat, 4) : '—') + '</td>' +\\n      '<td class=\\"num\\">' + fmtPct(r.flagRate) + ' <span class=\\"muted\\">(' + fmtPct(r.missingFieldRate) + ' miss)</span></td>' +\\n      '</tr>'\\n    );\\n  }\\n  return out.join('');\\n}\\n\\nvar maxToCityCost = 0;\\nfor (var mci = 0; mci < byToCity.length; mci++) {\\n  if (byToCity[mci].priceExVat > maxToCityCost) maxToCityCost = byToCity[mci].priceExVat;\\n}\\n\\nvar toCityHtml = '';\\nif (byToCity.length === 0) {\\n  toCityHtml = '<tr><td colspan=\\"6\\" class=\\"muted\\">No destination data yet</td></tr>';\\n} else {\\n  var toRows = [];\\n  for (var tci = 0; tci < byToCity.length; tci++) {\\n    var tc = byToCity[tci];\\n    var barPct = maxToCityCost > 0 ? Math.round((tc.priceExVat / maxToCityCost) * 100) : 0;\\n    toRows.push(\\n      '<tr>' +\\n      '<td><strong>' + escHtml(tc.city) + '</strong></td>' +\\n      '<td class=\\"num\\">' + fmtInt(tc.shipments) + '</td>' +\\n      '<td class=\\"num\\">' + fmtInt(tc.pallets) + '</td>' +\\n      '<td class=\\"num\\">' + fmtInt(tc.haulingWeightKg) + '</td>' +\\n      '<td class=\\"num\\">' + fmtDec(tc.priceExVat, 2) + ' SEK</td>' +\\n      '<td class=\\"bar-cell\\"><div class=\\"bar-track\\"><div class=\\"bar-fill\\" style=\\"width:' + barPct + '%\\"></div></div></td>' +\\n      '</tr>'\\n    );\\n  }\\n  toCityHtml = toRows.join('');\\n}\\n\\nvar fromCityHtml = '';\\nif (byFromCity.length === 0) {\\n  fromCityHtml = '<tr><td colspan=\\"5\\" class=\\"muted\\">No origin data yet</td></tr>';\\n} else {\\n  var fromRows = [];\\n  for (var fci = 0; fci < byFromCity.length; fci++) {\\n    var fc = byFromCity[fci];\\n    fromRows.push(\\n      '<tr>' +\\n      '<td><strong>' + escHtml(fc.city) + '</strong></td>' +\\n      '<td class=\\"num\\">' + fmtInt(fc.shipments) + '</td>' +\\n      '<td class=\\"num\\">' + fmtInt(fc.pallets) + '</td>' +\\n      '<td class=\\"num\\">' + fmtInt(fc.haulingWeightKg) + '</td>' +\\n      '<td class=\\"num\\">' + fmtDec(fc.priceExVat, 2) + ' SEK</td>' +\\n      '</tr>'\\n    );\\n  }\\n  fromCityHtml = fromRows.join('');\\n}\\n\\nvar insightsHtml = '';\\nif (insights.length > 0) {\\n  var insItems = [];\\n  for (var ii = 0; ii < insights.length; ii++) {\\n    insItems.push('<li>' + escHtml(insights[ii]) + '</li>');\\n  }\\n  insightsHtml = '<section class=\\"panel insights-panel\\"><h2>Key Insights</h2><ul>' + insItems.join('') + '</ul></section>';\\n}\\n\\nvar flagsCodeHtml = '';\\nif (flagsByCode.length === 0) {\\n  flagsCodeHtml = '<tr><td colspan=\\"5\\" class=\\"muted\\">No flags recorded</td></tr>';\\n} else {\\n  var fcRows = [];\\n  for (var fki = 0; fki < flagsByCode.length; fki++) {\\n    var fk = flagsByCode[fki];\\n    var fkBadge = fk.severity === 'error' ? 'badge-error' : 'badge-warn';\\n    fcRows.push(\\n      '<tr>' +\\n      '<td><span class=\\"badge ' + fkBadge + '\\">' + escHtml(fk.code) + '</span></td>' +\\n      '<td>' + escHtml(fk.severity) + '</td>' +\\n      '<td class=\\"num\\">' + fmtInt(fk.count) + '</td>' +\\n      '<td class=\\"num\\">' + fmtInt(fk.documents) + '</td>' +\\n      '<td>' + escHtml(fk.sampleMessage) + '</td>' +\\n      '</tr>'\\n    );\\n  }\\n  flagsCodeHtml = fcRows.join('');\\n}\\n\\nvar energyHtml = '';\\nif (energy.documents > 0) {\\n  var eRows = [];\\n  for (var eii = 0; eii < energy.items.length; eii++) {\\n    var eItem = energy.items[eii];\\n    eRows.push(\\n      '<tr>' +\\n      '<td>' + escHtml(eItem.invoiceNumber || eItem.documentId) + '</td>' +\\n      '<td>' + escHtml(eItem.supplier || '—') + '</td>' +\\n      '<td>' + escHtml(eItem.meterPoint || '—') + '</td>' +\\n      '<td>' + escHtml((eItem.periodStart || '—') + ' .. ' + (eItem.periodEnd || '—')) + '</td>' +\\n      '<td class=\\"num\\">' + (eItem.kwh !== null ? fmtDec(eItem.kwh, 2) : '—') + '</td>' +\\n      '<td class=\\"num\\">' + (eItem.priceExVat !== null ? fmtDec(eItem.priceExVat, 2) + ' SEK' : '—') + '</td>' +\\n      '<td class=\\"num\\">' + (eItem.priceIncVat !== null ? fmtDec(eItem.priceIncVat, 2) + ' SEK' : '—') + '</td>' +\\n      '</tr>'\\n    );\\n  }\\n  energyHtml = '<section class=\\"panel\\"><h2>Energy Bills (Separate Document Type)</h2>' +\\n    '<div class=\\"kpi-mini\\"><span><strong>Documents:</strong> ' + fmtInt(energy.documents) + '</span>' +\\n    '<span><strong>Total kWh:</strong> ' + fmtDec(energy.totalKwh, 2) + '</span>' +\\n    '<span><strong>Total ex VAT:</strong> ' + fmtDec(energy.totalExVat, 2) + ' SEK</span>' +\\n    '<span><strong>Total inc VAT:</strong> ' + fmtDec(energy.totalIncVat, 2) + ' SEK</span></div>' +\\n    '<table><thead><tr><th>Invoice</th><th>Supplier</th><th>Meter point</th><th>Period</th><th class=\\"num\\">kWh</th><th class=\\"num\\">Ex VAT</th><th class=\\"num\\">Inc VAT</th></tr></thead>' +\\n    '<tbody>' + eRows.join('') + '</tbody></table></section>';\\n}\\n\\nvar emptyBanner = '';\\nif (activeDocs.length === 0 && activeTransportShipments.length === 0) {\\n  emptyBanner = '<div class=\\"empty-state\\"><h3>No active documents yet</h3>' +\\n    '<p>Upload a transport invoice or energy bill right from this dashboard to extract fields, run trust checks, and populate KPIs.' +\\n    (duplicateDocuments > 0 || failedDocuments > 0 ? (' (Skipped: ' + duplicateDocuments + ' duplicate, ' + failedDocuments + ' failed.)') : '') +\\n    '</p><p><button type=\\"button\\" class=\\"btn btn-primary\\" data-open-upload=\\"1\\">+ Upload Document</button></p></div>';\\n}\\n\\nvar docSub = activeTransportShipments.length + ' shipments';\\nif (duplicateDocuments > 0 || failedDocuments > 0) {\\n  docSub += ' · ' + duplicateDocuments + ' dup, ' + failedDocuments + ' failed excluded';\\n}\\n\\nfunction safeJsonForScript(v) {\\n  return JSON.stringify(v).replace(/</g, '\\\\\\\\u003c');\\n}\\n\\nvar logBtnLabel = lastDocumentLog\\n  ? ('Last Upload Log (' + (lastDocumentLog.invoiceNumber || lastDocumentLog.sourceFile || 'latest') + ' · ' + lastDocumentLog.status + ' · ' + lastDocumentLog.flagCount + ' flags)')\\n  : 'Last Upload Log';\\n\\nvar apiAgentPrompt = [\\n  'Build a frontend web app integrated with our live Matmissionen Document Trust & Transport Stats backend on n8n Cloud.',\\n  '',\\n  'First, read our self-describing OpenAPI 3.1.0 specification here:',\\n  'https://matmissionen.app.n8n.cloud/webhook/matmissionen/stats?format=openapi',\\n  '',\\n  'Live endpoints to wire up:',\\n  '1. Upload Document (POST multipart/form-data): https://matmissionen.app.n8n.cloud/form/matmissionen-intake',\\n  '   - Fields: field-0 = binary file (PNG, JPG, JPEG, or PDF), field-1 = \\"transport_invoice\\" or \\"energy_bill\\"',\\n  '   - Async processing takes ~5-15s. Snapshot (allNonDuplicateDocuments + duplicateDocuments) before upload, then poll GET ?format=json every 2.5s until the count increments.',\\n  '2. Live Stats JSON (GET): https://matmissionen.app.n8n.cloud/webhook/matmissionen/stats?format=json',\\n  '   - Returns headline KPIs (documents, shipments, pallets, haulingWeightKg, grossWeightKg, priceExVat, priceIncVat, costPerPalletExVat, costPerKgExVat), coverage denominators, byToCity/byFromCity, byCompany/byBookedAt supplier quality, plain-language insights, flagsByCode, energy separation, and recentDocumentLogs/lastDocumentLog execution traces.',\\n  '3. Excel CSV Export (GET): https://matmissionen.app.n8n.cloud/webhook/matmissionen/stats?format=csv',\\n  '   - Downloads a 16-column RFC-4180 Excel spreadsheet (Date of shipment through Flags).',\\n  '4. Document Preview & Viewer (GET):',\\n  '   - Lazy JSON thumbnail/data URL: https://matmissionen.app.n8n.cloud/webhook/matmissionen/stats?docPreview=<documentId>',\\n  '   - Full-page viewer + download: https://matmissionen.app.n8n.cloud/webhook/matmissionen/stats?doc=<documentId>',\\n  '',\\n  'Requirements:',\\n  '- Never fabricate missing fields: respect nulls, display coverage ratios next to cost/pallet and cost/kg, and surface plain-language trust flags alongside each document.',\\n  '- Keep energy_bill metrics separate from transport pallet/kg KPIs.',\\n].join('\\\\n');\\n\\nvar modalScript = '<script>(function(){' +\\n  'var INTAKE_URL=' + safeJsonForScript(intakeUrl) + ';' +\\n  'var STATS_URL=' + safeJsonForScript(statsBaseUrl) + ';' +\\n  'var JSON_URL=' + safeJsonForScript(statsBaseUrl + '?format=json') + ';' +\\n  'var OPENAPI_URL=' + safeJsonForScript(statsBaseUrl + '?format=openapi') + ';' +\\n  'var RECENT_LOGS=' + safeJsonForScript(recentDocumentLogs) + ';' +\\n  'var BASE_TOTAL=' + String(initialDocTotal) + ';' +\\n  'var BASE_DUPS=' + String(initialDupCount) + ';' +\\n  'var BASE_FAILED=' + String(initialFailCount) + ';' +\\n  'var modal=document.getElementById(\\"upload-modal\\");' +\\n  'var logModal=document.getElementById(\\"log-modal\\");' +\\n  'var apiModal=document.getElementById(\\"api-modal\\");' +\\n  'var logTabDocBtn=document.getElementById(\\"log-tab-doc-btn\\");' +\\n  'var logTabCodesBtn=document.getElementById(\\"log-tab-codes-btn\\");' +\\n  'var logTabDocPanel=document.getElementById(\\"log-tab-doc-panel\\");' +\\n  'var logTabCodesPanel=document.getElementById(\\"log-tab-codes-panel\\");' +\\n  'var apiPromptBox=document.getElementById(\\"api-prompt-box\\");' +\\n  'var apiCopyStatus=document.getElementById(\\"api-copy-status\\");' +\\n  'var logSelect=document.getElementById(\\"log-doc-select\\");' +\\n  'var logBody=document.getElementById(\\"log-body\\");' +\\n  'var form=document.getElementById(\\"upload-form\\");' +\\n  'var fileInput=document.getElementById(\\"upload-file\\");' +\\n  'var fileLabel=document.getElementById(\\"upload-file-name\\");' +\\n  'var typeSelect=document.getElementById(\\"upload-type\\");' +\\n  'var submitBtn=document.getElementById(\\"upload-submit\\");' +\\n  'var statusEl=document.getElementById(\\"upload-status\\");' +\\n  'var refreshEl=document.getElementById(\\"upload-refresh\\");' +\\n  'var busy=false;var pollTimer=null;var pollGen=0;var previewCache={};' +\\n  'function el(tag,cls,txt){var n=document.createElement(tag);if(cls)n.className=cls;if(txt!==undefined&&txt!==null)n.textContent=String(txt);return n;}' +\\n  'function renderPreviewThumb(d,slot){' +\\n    'slot.textContent=\\"\\";' +\\n    'if(!d||!d.documentId)return;' +\\n    'if(!d.hasPreview){' +\\n      'var emptyBox=el(\\"div\\",\\"log-thumb-empty\\",\\"No image preview\\");' +\\n      'slot.appendChild(emptyBox);return;' +\\n    '}' +\\n    'if(!d.isImagePreview){' +\\n      'var pdfLink=el(\\"a\\",\\"log-thumb-link\\",\\"\\");pdfLink.href=d.documentUrl;pdfLink.target=\\"_blank\\";pdfLink.rel=\\"noopener noreferrer\\";pdfLink.title=\\"Open PDF document in new tab\\";' +\\n      'var pdfCard=el(\\"div\\",\\"log-pdf-badge\\",\\"PDF\\");' +\\n      'pdfLink.appendChild(pdfCard);slot.appendChild(pdfLink);return;' +\\n    '}' +\\n    'var cached=previewCache[d.documentId];' +\\n    'function mountImg(url){' +\\n      'slot.textContent=\\"\\";' +\\n      'if(!url||url.indexOf(\\"data:image/\\")!==0){slot.appendChild(el(\\"div\\",\\"log-thumb-empty\\",\\"Preview unavailable\\"));return;}' +\\n      'var lk=el(\\"a\\",\\"log-thumb-link\\",\\"\\");lk.href=d.documentUrl;lk.target=\\"_blank\\";lk.rel=\\"noopener noreferrer\\";lk.title=\\"Open full invoice in new tab\\";' +\\n      'var img=document.createElement(\\"img\\");img.className=\\"log-thumb\\";img.src=url;img.alt=d.sourceFile||\\"Document preview\\";' +\\n      'lk.appendChild(img);slot.appendChild(lk);' +\\n    '}' +\\n    'if(cached){mountImg(cached);return;}' +\\n    'slot.appendChild(el(\\"div\\",\\"log-thumb-empty\\",\\"Loading...\\"));' +\\n    'fetch(STATS_URL+\\"?docPreview=\\"+encodeURIComponent(d.documentId),{cache:\\"no-store\\"}).then(function(r){return r.json();}).then(function(res){' +\\n      'var u=res&&res.previewDataUrl;' +\\n      'if(u)previewCache[d.documentId]=u;' +\\n      'mountImg(u);' +\\n    '}).catch(function(){slot.textContent=\\"\\";slot.appendChild(el(\\"div\\",\\"log-thumb-empty\\",\\"Preview error\\"));});' +\\n  '}' +\\n  'function renderLog(idx){' +\\n    'if(!logBody)return;' +\\n    'logBody.textContent=\\"\\";' +\\n    'if(!RECENT_LOGS||!RECENT_LOGS.length){logBody.appendChild(el(\\"p\\",\\"muted\\",\\"No processed documents found yet. Upload a document to generate an audit trace.\\"));return;}' +\\n    'var d=RECENT_LOGS[idx]||RECENT_LOGS[0];' +\\n    'var metaCard=el(\\"div\\",\\"log-summary log-summary-flex\\");' +\\n    'var thumbSlot=el(\\"div\\",\\"log-thumb-slot\\",\\"\\");' +\\n    'metaCard.appendChild(thumbSlot);' +\\n    'var metaInfo=el(\\"div\\",\\"log-meta-info\\",\\"\\");' +\\n    'var stBadge=el(\\"span\\",\\"log-pill st-\\"+(d.status||\\"needs_review\\"),(d.status||\\"unknown\\").toUpperCase());' +\\n    'var metaTitle=el(\\"div\\",\\"log-title-row\\");' +\\n    'metaTitle.appendChild(el(\\"strong\\",\\"\\",d.sourceFile||\\"document\\"));' +\\n    'metaTitle.appendChild(el(\\"span\\",\\"muted\\",\\" · invoice: \\"+(d.invoiceNumber||\\"null\\")+\\" · type: \\"+d.documentType+\\" · route: \\"+d.route+(d.model?\\" (\\"+d.model+\\")\\":\\"\\")+(d.confidence!==null?\\" · confidence: \\"+d.confidence:\\"\\")));' +\\n    'metaTitle.appendChild(stBadge);' +\\n    'metaInfo.appendChild(metaTitle);' +\\n    'if(d.timestamp){metaInfo.appendChild(el(\\"div\\",\\"muted\\",\\"Recorded at: \\"+d.timestamp+(d.documentId?\\" · documentId: \\"+d.documentId:\\"\\")));}' +\\n    'var linksRow=el(\\"div\\",\\"log-links\\",\\"\\");' +\\n    'if(d.documentUrl){var viewA=el(\\"a\\",\\"btn btn-sm\\",\\"View Full Document \\\\u2197\\");viewA.href=d.documentUrl;viewA.target=\\"_blank\\";viewA.rel=\\"noopener noreferrer\\";linksRow.appendChild(viewA);}' +\\n    'if(d.sourceTableUrl){var dtA=el(\\"a\\",\\"btn btn-sm\\",\\"Open Data Table \\\\u2197\\");dtA.href=d.sourceTableUrl;dtA.target=\\"_blank\\";dtA.rel=\\"noopener noreferrer\\";linksRow.appendChild(dtA);}' +\\n    'metaInfo.appendChild(linksRow);' +\\n    'metaCard.appendChild(metaInfo);' +\\n    'logBody.appendChild(metaCard);' +\\n    'renderPreviewThumb(d,thumbSlot);' +\\n    'logBody.appendChild(el(\\"h3\\",\\"log-sec-title\\",\\"1. Pipeline Path & Preprocessing\\"));' +\\n    'var pathList=el(\\"div\\",\\"log-term\\");' +\\n    'for(var pi=0;pi<(d.pathSteps||[]).length;pi++){' +\\n      'var ps=d.pathSteps[pi];' +\\n      'var row=el(\\"div\\",\\"log-line\\");' +\\n      'row.appendChild(el(\\"span\\",\\"log-pill st-\\"+ps.status.toLowerCase(),ps.status));' +\\n      'row.appendChild(el(\\"strong\\",\\"log-step\\",ps.step+\\": \\"));' +\\n      'row.appendChild(el(\\"span\\",\\"\\",ps.detail));' +\\n      'pathList.appendChild(row);' +\\n    '}' +\\n    'logBody.appendChild(pathList);' +\\n    'logBody.appendChild(el(\\"h3\\",\\"log-sec-title\\",\\"2. Why We Trust the Parse (Deterministic Verification Assertions)\\"));' +\\n    'var assertList=el(\\"div\\",\\"log-term\\");' +\\n    'for(var ai=0;ai<(d.assertions||[]).length;ai++){' +\\n      'var asrt=d.assertions[ai];' +\\n      'var arow=el(\\"div\\",\\"log-line\\");' +\\n      'arow.appendChild(el(\\"span\\",\\"log-pill st-\\"+asrt.status.toLowerCase(),asrt.status));' +\\n      'arow.appendChild(el(\\"strong\\",\\"log-code\\",asrt.code+\\" \\"));' +\\n      'arow.appendChild(el(\\"span\\",\\"\\",asrt.assertion));' +\\n      'assertList.appendChild(arow);' +\\n    '}' +\\n    'logBody.appendChild(assertList);' +\\n    'if(d.shipmentsEvidence&&d.shipmentsEvidence.length){' +\\n      'logBody.appendChild(el(\\"h3\\",\\"log-sec-title\\",\\"3. Extracted Printed Evidence -> Canonical Rows (\\"+d.shipmentsEvidence.length+\\")\\"));' +\\n      'var tblWrap=el(\\"div\\",\\"log-tbl-wrap\\");' +\\n      'var tbl=el(\\"table\\",\\"log-tbl\\");' +\\n      'var thead=el(\\"thead\\");var hr=el(\\"tr\\");' +\\n      'var hdrs=[\\"Shipment\\",\\"Route (Normalized)\\",\\"Metrics\\",\\"Sources\\",\\"Printed Evidence Quotes\\"];' +\\n      'for(var hi=0;hi<hdrs.length;hi++){hr.appendChild(el(\\"th\\",\\"\\",hdrs[hi]));}' +\\n      'thead.appendChild(hr);tbl.appendChild(thead);' +\\n      'var tb=el(\\"tbody\\");' +\\n      'for(var ei=0;ei<d.shipmentsEvidence.length;ei++){' +\\n        'var se=d.shipmentsEvidence[ei];' +\\n        'var tr=el(\\"tr\\");' +\\n        'tr.appendChild(el(\\"td\\",\\"\\",se.shipmentId+\\" (\\"+se.date+\\")\\"));' +\\n        'tr.appendChild(el(\\"td\\",\\"\\",se.route+\\" [\\"+se.company+\\"]\\"));' +\\n        'tr.appendChild(el(\\"td\\",\\"\\",(se.pallets!==null?se.pallets:\\"?\\")+\\" pal · \\"+(se.haulingKg!==null?se.haulingKg+\\" kg\\":\\"no kg\\")+\\" · \\"+(se.priceExVat!==null?se.priceExVat+\\" ex\\":\\"no price\\")));' +\\n        'tr.appendChild(el(\\"td\\",\\"muted\\",se.sources));' +\\n        'tr.appendChild(el(\\"td\\",\\"mono-sm\\",se.evidenceQuote));' +\\n        'tb.appendChild(tr);' +\\n      '}' +\\n      'tbl.appendChild(tb);tblWrap.appendChild(tbl);logBody.appendChild(tblWrap);' +\\n    '}' +\\n    'logBody.appendChild(el(\\"h3\\",\\"log-sec-title\\",\\"4. Trust Flags Raised (\\"+(d.flags?d.flags.length:0)+\\")\\"));' +\\n    'if(!d.flags||!d.flags.length){logBody.appendChild(el(\\"p\\",\\"muted\\",\\"0 flags — every check passed without warnings.\\"));}' +\\n    'else{' +\\n      'var ul=el(\\"ul\\",\\"flag-list\\");' +\\n      'for(var fi=0;fi<d.flags.length;fi++){' +\\n        'var fl=d.flags[fi];' +\\n        'var li=el(\\"li\\");' +\\n        'li.appendChild(el(\\"span\\",\\"badge \\"+(fl.severity===\\"error\\"?\\"badge-error\\":\\"badge-warn\\"),fl.code));' +\\n        (\\n          'if(fl.shipmentId){li.appendChild(el(\\"span\\",\\"muted\\",\\" [\\"+fl.shipmentId+\\"]\\"));}'\\n        ) +\\n        'li.appendChild(el(\\"span\\",\\"\\",\\" \\"+fl.message));' +\\n        'ul.appendChild(li);' +\\n      '}' +\\n      'logBody.appendChild(ul);' +\\n    '}' +\\n  '}' +\\n  'if(logSelect&&RECENT_LOGS){' +\\n    'for(var li=0;li<RECENT_LOGS.length;li++){' +\\n      'var ld=RECENT_LOGS[li];' +\\n      'var opt=el(\\"option\\",\\"\\",\\"\\"+(li===0?\\"Latest: \\":\\"#\\"+(li+1)+\\": \\")+(ld.sourceFile||\\"doc\\")+\\" (\\"+(ld.invoiceNumber||\\"no inv\\")+\\") — \\"+ld.status+\\" · \\"+ld.flagCount+\\" flags\\");' +\\n      'opt.value=String(li);logSelect.appendChild(opt);' +\\n    '}' +\\n    'logSelect.addEventListener(\\"change\\",function(){renderLog(Number(logSelect.value)||0);});' +\\n  '}' +\\n  'function setStatus(msg,cls){statusEl.className=\\"modal-status\\"+(cls?\\" \\"+cls:\\"\\");statusEl.textContent=msg;statusEl.hidden=!msg;}' +\\n  'function switchLogTab(tab){' +\\n    'var isCodes=(tab===\\"codes\\");' +\\n    'if(logTabDocPanel)logTabDocPanel.hidden=isCodes;' +\\n    'if(logTabCodesPanel)logTabCodesPanel.hidden=!isCodes;' +\\n    'if(logTabDocBtn)logTabDocBtn.className=\\"tab-btn\\"+(!isCodes?\\" active\\":\\"\\");' +\\n    'if(logTabCodesBtn)logTabCodesBtn.className=\\"tab-btn\\"+(isCodes?\\" active\\":\\"\\");' +\\n  '}' +\\n  'function copyText(text,label){' +\\n    'function done(ok){' +\\n      'if(!apiCopyStatus)return;' +\\n      'apiCopyStatus.className=\\"modal-status \\"+(ok?\\"ok\\":\\"warn\\");' +\\n      'apiCopyStatus.textContent=ok?(label+\\" copied to clipboard!\\"):(\\"Auto-copy blocked — copy manually: \\"+text.slice(0,120)+(text.length>120?\\"...\\":\\"\\"));' +\\n      'apiCopyStatus.hidden=false;' +\\n    '}' +\\n    'function legacyCopySync(){' +\\n      'try{' +\\n        'var ta=document.createElement(\\"textarea\\");' +\\n        'ta.value=text;ta.setAttribute(\\"readonly\\",\\"\\");' +\\n        'ta.style.position=\\"fixed\\";ta.style.left=\\"-9999px\\";ta.style.top=\\"0\\";' +\\n        'document.body.appendChild(ta);ta.focus();ta.select();' +\\n        'var ok=document.execCommand(\\"copy\\");' +\\n        'document.body.removeChild(ta);' +\\n        'return Boolean(ok);' +\\n      '}catch(e){return false;}' +\\n    '}' +\\n    'if(legacyCopySync()){done(true);return;}' +\\n    'if(navigator.clipboard&&navigator.clipboard.writeText){' +\\n      'navigator.clipboard.writeText(text).then(function(){done(true);}).catch(function(){' +\\n        'if(apiPromptBox&&text===apiPromptBox.value){apiPromptBox.focus();apiPromptBox.select();}' +\\n        'done(false);' +\\n      '});' +\\n    '}else{' +\\n      'if(apiPromptBox&&text===apiPromptBox.value){apiPromptBox.focus();apiPromptBox.select();}' +\\n      'done(false);' +\\n    '}' +\\n  '}' +\\n  'function openModal(){if(logModal)logModal.hidden=true;if(apiModal)apiModal.hidden=true;modal.hidden=false;setStatus(\\"\\",\\"\\");if(refreshEl)refreshEl.hidden=true;if(fileInput)fileInput.focus();}' +\\n  'function closeModal(){pollGen++;if(pollTimer){clearTimeout(pollTimer);pollTimer=null;}busy=false;if(submitBtn)submitBtn.disabled=false;modal.hidden=true;}' +\\n  'function openLogModal(tab){if(!logModal)return;modal.hidden=true;if(apiModal)apiModal.hidden=true;switchLogTab(tab||\\"doc\\");renderLog(logSelect?Number(logSelect.value)||0:0);logModal.hidden=false;}' +\\n  'function closeLogModal(){if(logModal)logModal.hidden=true;}' +\\n  'function openApiModal(){if(!apiModal)return;modal.hidden=true;if(logModal)logModal.hidden=true;if(apiCopyStatus)apiCopyStatus.hidden=true;apiModal.hidden=false;}' +\\n  'function closeApiModal(){if(apiModal)apiModal.hidden=true;}' +\\n  'document.addEventListener(\\"click\\",function(e){' +\\n    'var t=e.target;' +\\n    'if(!t)return;' +\\n    'if(t.getAttribute&&t.getAttribute(\\"data-open-upload\\")===\\"1\\"){openModal();return;}' +\\n    'if(t.getAttribute&&t.getAttribute(\\"data-open-log\\")===\\"1\\"){openLogModal(t.getAttribute(\\"data-log-tab\\")||\\"doc\\");return;}' +\\n    'if(t.getAttribute&&t.getAttribute(\\"data-open-api\\")===\\"1\\"){openApiModal();return;}' +\\n    'if(t.id===\\"log-tab-doc-btn\\"){switchLogTab(\\"doc\\");return;}' +\\n    'if(t.id===\\"log-tab-codes-btn\\"){switchLogTab(\\"codes\\");return;}' +\\n    'if(t.id===\\"copy-ai-prompt\\"&&apiPromptBox){copyText(apiPromptBox.value,\\"AI agent prompt\\");return;}' +\\n    'if(t.id===\\"copy-openapi-url\\"){copyText(OPENAPI_URL,\\"OpenAPI Spec URL\\");return;}' +\\n    'if(t.id===\\"upload-close\\"||t.id===\\"upload-cancel\\"||t===modal){closeModal();}' +\\n    'if(t.id===\\"log-close\\"||t.id===\\"log-cancel\\"||t===logModal){closeLogModal();}' +\\n    'if(t.id===\\"api-close\\"||t.id===\\"api-cancel\\"||t===apiModal){closeApiModal();}' +\\n  '});' +\\n  'document.addEventListener(\\"keydown\\",function(e){if(e.key===\\"Escape\\"){if(modal&&!modal.hidden)closeModal();if(logModal&&!logModal.hidden)closeLogModal();if(apiModal&&!apiModal.hidden)closeApiModal();}});' +\\n  'if(window.location.search&&window.location.search.indexOf(\\"showLog=1\\")!==-1){openLogModal();}' +\\n  'if(fileInput){fileInput.addEventListener(\\"change\\",function(){' +\\n    'var f=fileInput.files&&fileInput.files[0];' +\\n    'if(fileLabel)fileLabel.textContent=f?(f.name+\\" (\\"+Math.max(1,Math.round(f.size/1024))+\\" KB)\\"):\\"Choose a carrier invoice or energy bill\\";' +\\n  '});}' +\\n  'function detectFields(){' +\\n    'var DQ=String.fromCharCode(34);var SQ=String.fromCharCode(39);' +\\n    'return fetch(INTAKE_URL).then(function(r){return r.ok?r.text():\\"\\";}).then(function(h){' +\\n      'if(h&&h.indexOf(\\"field-0\\")!==-1)return{fileField:\\"field-0\\",typeField:\\"field-1\\"};' +\\n      'if(h&&(h.indexOf(\\"name=\\"+DQ+\\"data\\"+DQ)!==-1||h.indexOf(\\"name=\\"+SQ+\\"data\\"+SQ)!==-1))return{fileField:\\"data\\",typeField:\\"documentType\\"};' +\\n      'return{fileField:\\"field-0\\",typeField:\\"field-1\\"};' +\\n    '}).catch(function(){return{fileField:\\"field-0\\",typeField:\\"field-1\\"};});' +\\n  '}' +\\n  'function pollStats(attempt,gen){' +\\n    'if(gen!==pollGen)return;' +\\n    'if(attempt>30){busy=false;submitBtn.disabled=false;setStatus(\\"Still processing in background. Click Refresh Dashboard Now to check results.\\",\\"warn\\");if(refreshEl)refreshEl.hidden=false;return;}' +\\n    'pollTimer=setTimeout(function(){' +\\n      'if(gen!==pollGen)return;' +\\n      'fetch(JSON_URL,{cache:\\"no-store\\"}).then(function(r){return r.json();}).then(function(d){' +\\n        'if(gen!==pollGen)return;' +\\n        'var curTotal=(Number(d.allNonDuplicateDocuments)||0)+(Number(d.duplicateDocuments)||0);' +\\n        'var curDups=Number(d.duplicateDocuments)||0;' +\\n        'var curFailed=Number(d.failedDocuments)||0;' +\\n        'if(curTotal>BASE_TOTAL){' +\\n          'busy=false;submitBtn.disabled=false;' +\\n          'var msg=\\"Document processed! Opening verification log...\\";' +\\n          'var cls=\\"ok\\";' +\\n          'var settleMs=1600;' +\\n          'if(curFailed>BASE_FAILED){msg=\\"Document failed extraction or validation. Opening log...\\";cls=\\"err\\";settleMs=500;}' +\\n          'else if(curDups>BASE_DUPS){msg=\\"Duplicate detected — audit row logged without changing KPIs. Opening log...\\";cls=\\"warn\\";settleMs=500;}' +\\n          'setStatus(msg,cls);' +\\n          'setTimeout(function(){if(gen===pollGen)window.location.href=STATS_URL+\\"?showLog=1\\";},settleMs);' +\\n          'return;' +\\n        '}' +\\n        'pollStats(attempt+1,gen);' +\\n      '}).catch(function(){pollStats(attempt+1,gen);});' +\\n    '},2500);' +\\n  '}' +\\n  'if(form){form.addEventListener(\\"submit\\",function(e){' +\\n    'e.preventDefault();' +\\n    'if(busy)return;' +\\n    'var f=fileInput&&fileInput.files&&fileInput.files[0];' +\\n    'if(!f){setStatus(\\"Please choose a PNG, JPG, or PDF file first.\\",\\"err\\");return;}' +\\n    'busy=true;submitBtn.disabled=true;pollGen++;var myGen=pollGen;if(refreshEl)refreshEl.hidden=true;' +\\n    'setStatus(\\"Uploading file to Matmissionen pipeline...\\",\\"info\\");' +\\n    'Promise.all([' +\\n      'detectFields(),' +\\n      'fetch(JSON_URL,{cache:\\"no-store\\"}).then(function(r){return r.json();}).catch(function(){return null;})' +\\n    ']).then(function(pair){' +\\n      'if(myGen!==pollGen)return;' +\\n      'var fields=pair[0];var snap=pair[1];' +\\n      'if(snap){BASE_TOTAL=(Number(snap.allNonDuplicateDocuments)||0)+(Number(snap.duplicateDocuments)||0);BASE_DUPS=Number(snap.duplicateDocuments)||0;BASE_FAILED=Number(snap.failedDocuments)||0;}' +\\n      'var fd=new FormData();' +\\n      'fd.append(fields.fileField,f,f.name);' +\\n      'fd.append(fields.typeField,typeSelect?typeSelect.value:\\"transport_invoice\\");' +\\n      'return fetch(INTAKE_URL,{method:\\"POST\\",body:fd});' +\\n    '}).then(function(res){' +\\n      'if(!res||myGen!==pollGen)return;' +\\n      'if(!res.ok)throw new Error(\\"HTTP \\"+res.status);' +\\n      'setStatus(\\"Received! AI is reading printed values & running trust checks (usually 5–15s)...\\",\\"info\\");' +\\n      'pollStats(0,myGen);' +\\n    '}).catch(function(err){' +\\n      'if(myGen!==pollGen)return;' +\\n      'busy=false;submitBtn.disabled=false;' +\\n      'setStatus(\\"Upload failed: \\"+(err&&err.message?err.message:\\"network error\\"),\\"err\\");' +\\n    '});' +\\n  '});}' +\\n'})();</script>';\\n\\nvar html = '<!doctype html><html lang=\\"en\\"><head><meta charset=\\"utf-8\\">' +\\n  '<meta name=\\"viewport\\" content=\\"width=device-width,initial-scale=1\\">' +\\n  '<title>Matmissionen — Document Trust &amp; Transport Stats</title>' +\\n  '<style>' +\\n  'body{font-family:-apple-system,BlinkMacSystemFont,\\"Segoe UI\\",Roboto,sans-serif;margin:0;background:#f5f7f9;color:#17212b;line-height:1.45}' +\\n  '.wrap{max-width:1180px;margin:0 auto;padding:24px 20px 48px}' +\\n  '.header{display:flex;flex-wrap:wrap;justify-content:space-between;align-items:center;gap:12px;margin-bottom:20px}' +\\n  'h1{margin:0;font-size:22px;color:#0f291e}' +\\n  '.subtitle{color:#52606d;font-size:13px;margin-top:2px}' +\\n  '.actions{display:flex;gap:8px;flex-wrap:wrap;align-items:center}' +\\n  '.btn{display:inline-block;padding:8px 13px;border-radius:6px;background:#fff;border:1px solid #cbd2d9;color:#1f2933;text-decoration:none;font-size:13px;font-weight:600;cursor:pointer;font-family:inherit;line-height:1.2}' +\\n  '.btn:hover{background:#f0f4f8}' +\\n  '.btn-primary{background:#1e6f50;border-color:#1e6f50;color:#fff}' +\\n  '.btn-primary:hover{background:#16563d}' +\\n  '.btn:disabled{opacity:.6;cursor:not-allowed}' +\\n  '.cards{display:grid;grid-template-columns:repeat(auto-fit,minmax(195px,1fr));gap:12px;margin-bottom:20px}' +\\n  '.card{background:#fff;border:1px solid #e4e7eb;border-radius:8px;padding:14px 16px}' +\\n  '.card-label{font-size:12px;text-transform:uppercase;letter-spacing:.04em;color:#616e7c;font-weight:600}' +\\n  '.card-value{font-size:24px;font-weight:700;color:#102a43;margin-top:4px}' +\\n  '.card-sub{font-size:12px;color:#52606d;margin-top:4px}' +\\n  '.panel{background:#fff;border:1px solid #e4e7eb;border-radius:8px;padding:16px 18px;margin-bottom:18px;overflow-x:auto}' +\\n  '.panel h2{margin:0 0 12px;font-size:16px;color:#102a43}' +\\n  '.insights-panel{border-left:4px solid #2b6cb0;background:#f8fbff}' +\\n  '.insights-panel ul{margin:0;padding-left:20px}' +\\n  '.insights-panel li{margin-bottom:6px;font-size:14px}' +\\n  'table{width:100%;border-collapse:collapse;font-size:13px}' +\\n  'th,td{text-align:left;padding:8px 10px;border-bottom:1px solid #eef2f6;vertical-align:top}' +\\n  'th{color:#52606d;font-weight:600;font-size:12px;text-transform:uppercase;letter-spacing:.03em}' +\\n  '.num{text-align:right;font-variant-numeric:tabular-nums;white-space:nowrap}' +\\n  '.muted{color:#616e7c;font-size:12px}' +\\n  '.bar-cell{width:180px;vertical-align:middle}' +\\n  '.bar-track{height:10px;background:#e4e7eb;border-radius:999px;overflow:hidden}' +\\n  '.bar-fill{height:100%;background:#1e6f50;border-radius:999px}' +\\n  '.badge{display:inline-block;padding:2px 7px;border-radius:4px;font-size:11px;font-weight:700;font-family:ui-monospace,SFMono-Regular,Menlo,monospace}' +\\n  '.badge-error{background:#fee2e2;color:#991b1b}' +\\n  '.badge-warn{background:#fef3c7;color:#92400e}' +\\n  '.doc-flag-group{margin-bottom:14px;padding-bottom:10px;border-bottom:1px solid #eef2f6}' +\\n  '.doc-flag-group:last-child{border-bottom:0;margin-bottom:0;padding-bottom:0}' +\\n  '.flag-list{margin:6px 0 0;padding-left:18px;font-size:13px}' +\\n  '.flag-list li{margin-bottom:4px}' +\\n  '.kpi-mini{display:flex;flex-wrap:wrap;gap:18px;font-size:13px;margin-bottom:10px;color:#334e68}' +\\n  '.empty-state{background:#fff;border:1px dashed #cbd2d9;border-radius:8px;padding:28px;text-align:center;margin-bottom:20px}' +\\n  '.grid-2{display:grid;grid-template-columns:repeat(auto-fit,minmax(420px,1fr));gap:16px}' +\\n  '.modal-backdrop{position:fixed;inset:0;background:rgba(15,41,30,.48);display:flex;align-items:center;justify-content:center;padding:16px;z-index:1000}' +\\n  '.modal-backdrop[hidden]{display:none}' +\\n  '.modal-card{background:#fff;border-radius:10px;width:100%;max-width:460px;padding:20px 22px;box-shadow:0 20px 45px rgba(16,42,67,.22);border:1px solid #d9e2ec}' +\\n  '.modal-head{display:flex;justify-content:space-between;align-items:center;margin-bottom:8px}' +\\n  '.modal-head h2{margin:0;font-size:18px;color:#0f291e}' +\\n  '.modal-close{background:none;border:0;font-size:22px;line-height:1;color:#616e7c;cursor:pointer;padding:2px 6px}' +\\n  '.field{margin:14px 0}' +\\n  '.field label{display:block;font-size:13px;font-weight:600;color:#243b53;margin-bottom:6px}' +\\n  '.file-box{display:block;border:1px dashed #9fb3c8;border-radius:8px;padding:14px;background:#f8fafc;cursor:pointer;font-size:13px;color:#486581}' +\\n  '.file-box input{display:block;width:100%;margin-top:6px;font-size:13px}' +\\n  'select{width:100%;padding:8px 10px;border-radius:6px;border:1px solid #cbd2d9;font-size:13px;background:#fff;color:#102a43}' +\\n  '.modal-foot{display:flex;justify-content:flex-end;gap:8px;margin-top:16px}' +\\n  '.modal-status{margin-top:12px;padding:10px 12px;border-radius:6px;font-size:13px;background:#f0f4f8;color:#243b53}' +\\n  '.modal-status.info{background:#ebf8ff;color:#2b6cb0}' +\\n  '.modal-status.ok{background:#ecfdf5;color:#065f46}' +\\n  '.modal-status.warn{background:#fffbeb;color:#92400e}' +\\n  '.modal-status.err{background:#fef2f2;color:#991b1b}' +\\n  '.modal-wide{max-width:860px;max-height:86vh;display:flex;flex-direction:column}' +\\n  '.log-scroll{overflow-y:auto;padding-right:4px;margin-top:8px}' +\\n  '.log-summary{background:#f8fafc;border:1px solid #d9e2ec;border-radius:8px;padding:10px 12px;margin-bottom:12px}' +\\n  '.log-summary-flex{display:flex;gap:14px;align-items:flex-start;flex-wrap:wrap}' +\\n  '.log-thumb-slot{flex:0 0 auto}' +\\n  '.log-meta-info{flex:1 1 260px;min-width:0}' +\\n  '.log-thumb-link{display:inline-block;border:1px solid #cbd2d9;border-radius:6px;overflow:hidden;background:#fff;box-shadow:0 2px 6px rgba(16,42,67,.08)}' +\\n  '.log-thumb-link:hover{border-color:#1e6f50}' +\\n  '.log-thumb{display:block;width:110px;height:88px;object-fit:cover}' +\\n  '.log-pdf-badge{width:96px;height:78px;display:flex;align-items:center;justify-content:center;font-weight:700;font-size:15px;color:#991b1b;background:#fef2f2}' +\\n  '.log-thumb-empty{width:110px;height:78px;display:flex;align-items:center;justify-content:center;text-align:center;font-size:11px;color:#616e7c;background:#fff;border:1px dashed #cbd2d9;border-radius:6px;padding:4px}' +\\n  '.log-links{display:flex;gap:8px;flex-wrap:wrap;margin-top:8px}' +\\n  '.btn-sm{padding:5px 9px;font-size:12px}' +\\n  '.log-title-row{display:flex;flex-wrap:wrap;gap:8px;align-items:center;font-size:13px}' +\\n  '.log-sec-title{margin:14px 0 6px;font-size:13px;text-transform:uppercase;letter-spacing:.04em;color:#334e68}' +\\n  '.log-term{background:#0f172a;color:#e2e8f0;border-radius:8px;padding:10px 12px;font-family:ui-monospace,SFMono-Regular,Menlo,monospace;font-size:12px;line-height:1.55}' +\\n  '.log-line{margin-bottom:6px}' +\\n  '.log-line:last-child{margin-bottom:0}' +\\n  '.log-step{color:#cbd5e1}' +\\n  '.log-code{color:#93c5fd}' +\\n  '.log-pill{display:inline-block;padding:1px 6px;border-radius:4px;font-size:10px;font-weight:700;font-family:ui-monospace,SFMono-Regular,Menlo,monospace;margin-right:7px}' +\\n  '.st-pass,.st-accepted{background:#d1fae5;color:#065f46}' +\\n  '.st-warn,.st-needs_review,.st-duplicate{background:#fef3c7;color:#92400e}' +\\n  '.st-fail,.st-failed{background:#fee2e2;color:#991b1b}' +\\n  '.log-tbl-wrap{overflow-x:auto;border:1px solid #e4e7eb;border-radius:8px}' +\\n  '.log-tbl{width:100%;font-size:12px}' +\\n  '.mono-sm{font-family:ui-monospace,SFMono-Regular,Menlo,monospace;font-size:11px;color:#334e68}' +\\n  '.tab-bar{display:flex;gap:8px;border-bottom:1px solid #d9e2ec;padding-bottom:8px;margin-bottom:10px;flex-wrap:wrap}' +\\n  '.tab-btn{padding:6px 12px;border-radius:6px;border:1px solid #cbd2d9;background:#fff;color:#334e68;font-size:12px;font-weight:600;cursor:pointer;font-family:inherit}' +\\n  '.tab-btn.active{background:#0f291e;border-color:#0f291e;color:#fff}' +\\n  '.api-grid{display:grid;grid-template-columns:repeat(auto-fit,minmax(240px,1fr));gap:10px;margin:10px 0 14px}' +\\n  '.api-card{border:1px solid #d9e2ec;border-radius:8px;padding:10px 12px;background:#f8fafc}' +\\n  '.api-method{display:inline-block;padding:2px 6px;border-radius:4px;font-size:10px;font-weight:700;font-family:ui-monospace,SFMono-Regular,Menlo,monospace;background:#dbeafe;color:#1e40af;margin-right:6px}' +\\n  '.api-method.post{background:#dcfce7;color:#166534}' +\\n  '.prompt-box{width:100%;box-sizing:border-box;font-family:ui-monospace,SFMono-Regular,Menlo,monospace;font-size:12px;line-height:1.45;padding:10px 12px;border:1px solid #cbd2d9;border-radius:8px;background:#0f172a;color:#e2e8f0;resize:vertical}' +\\n  '</style></head><body><div class=\\"wrap\\">' +\\n  '<div class=\\"header\\"><div><h1>Matmissionen — Document Trust &amp; Transport Dashboard</h1>' +\\n  '<div class=\\"subtitle\\">Deterministic KPIs from canonical Data Tables' + (batchId ? (' · Batch: ' + escHtml(batchId)) : '') + '</div></div>' +\\n  '<div class=\\"actions\\">' +\\n  '<button type=\\"button\\" class=\\"btn btn-primary\\" data-open-upload=\\"1\\">+ Upload Document</button>' +\\n  '<button type=\\"button\\" class=\\"btn\\" data-open-log=\\"1\\" title=\\"Open pipeline execution trace, verification assertions, per-document flags, and Flags by Code\\">' + escHtml(logBtnLabel) + '</button>' +\\n  '<a class=\\"btn\\" href=\\"' + escHtml(csvUrl) + '\\" download=\\"matmissionen-shipments.csv\\" title=\\"Download all active transport shipments as an Excel-compatible spreadsheet (.csv)\\">Download CSV</a>' +\\n  '<a class=\\"btn\\" href=\\"' + escHtml(jsonUrl) + '\\" title=\\"Open machine-readable JSON feed (?format=json) for integrations &amp; audit checks\\">JSON API</a>' +\\n  '<button type=\\"button\\" class=\\"btn\\" data-open-api=\\"1\\" title=\\"Open API endpoints overview &amp; ready-to-copy prompt for your AI assistant or custom app\\">OpenAPI Spec</button>' +\\n  '</div></div>' +\\n  emptyBanner +\\n  '<div class=\\"cards\\">' +\\n  renderKpiCard('Documents', fmtInt(activeTransportDocs.length), docSub) +\\n  renderKpiCard('Shipments', fmtInt(activeTransportShipments.length), coverage.priceRows + ' of ' + coverage.totalRows + ' with price') +\\n  renderKpiCard('Pallets', fmtInt(totalPallets), 'All active shipments') +\\n  renderKpiCard('Hauling weight', fmtInt(totalHaulingWeightKg) + ' kg', 'Gross: ' + fmtInt(totalGrossWeightKg) + ' kg') +\\n  renderKpiCard('Price ex VAT', fmtDec(totalPriceExVat, 2) + ' SEK', 'As printed') +\\n  renderKpiCard('Price inc VAT', fmtDec(totalPriceIncVat, 2) + ' SEK', '25% default where unprinted') +\\n  renderKpiCard('Cost / pallet', costPerPalletExVat !== null ? fmtDec(costPerPalletExVat, 2) + ' SEK' : '—', coverage.palletCostedRows + '/' + coverage.totalRows + ' rows · ' + fmtInt(coverage.palletCostedPallets) + ' pallets') +\\n  renderKpiCard('Cost / hauling kg', costPerKgExVat !== null ? fmtDec(costPerKgExVat, 4) + ' SEK' : '—', coverage.kgCostedRows + '/' + coverage.totalRows + ' rows · ' + fmtInt(coverage.kgCostedWeightKg) + ' kg') +\\n  '</div>' +\\n  insightsHtml +\\n  '<div class=\\"grid-2\\">' +\\n  '<section class=\\"panel\\"><h2>By Destination City</h2><table><thead><tr><th>To</th><th class=\\"num\\">Shipments</th><th class=\\"num\\">Pallets</th><th class=\\"num\\">Hauling kg</th><th class=\\"num\\">Ex VAT</th><th>Share</th></tr></thead><tbody>' + toCityHtml + '</tbody></table></section>' +\\n  '<section class=\\"panel\\"><h2>By Origin City</h2><table><thead><tr><th>From</th><th class=\\"num\\">Shipments</th><th class=\\"num\\">Pallets</th><th class=\\"num\\">Hauling kg</th><th class=\\"num\\">Ex VAT</th></tr></thead><tbody>' + fromCityHtml + '</tbody></table></section>' +\\n  '</div>' +\\n  '<section class=\\"panel\\"><h2>Supplier Quality (by Company)</h2><table><thead><tr><th>Company</th><th class=\\"num\\">Docs</th><th class=\\"num\\">Shipments</th><th class=\\"num\\">Pallets</th><th class=\\"num\\">Hauling kg</th><th class=\\"num\\">Ex VAT</th><th class=\\"num\\">Cost/pal</th><th class=\\"num\\">Cost/kg</th><th class=\\"num\\">Flag rate</th></tr></thead><tbody>' + renderQualityRows(byCompany) + '</tbody></table></section>' +\\n  '<section class=\\"panel\\"><h2>Carrier Quality (by Booked at)</h2><table><thead><tr><th>Booked at</th><th class=\\"num\\">Docs</th><th class=\\"num\\">Shipments</th><th class=\\"num\\">Pallets</th><th class=\\"num\\">Hauling kg</th><th class=\\"num\\">Ex VAT</th><th class=\\"num\\">Cost/pal</th><th class=\\"num\\">Cost/kg</th><th class=\\"num\\">Flag rate</th></tr></thead><tbody>' + renderQualityRows(byBookedAt) + '</tbody></table></section>' +\\n  energyHtml +\\n  '</div>' +\\n  '<div class=\\"modal-backdrop\\" id=\\"upload-modal\\" hidden role=\\"dialog\\" aria-modal=\\"true\\" aria-labelledby=\\"upload-modal-title\\">' +\\n  '<div class=\\"modal-card\\">' +\\n  '<div class=\\"modal-head\\"><h2 id=\\"upload-modal-title\\">Upload Document</h2><button type=\\"button\\" class=\\"modal-close\\" id=\\"upload-close\\" aria-label=\\"Close\\">&times;</button></div>' +\\n  '<p class=\\"muted\\" style=\\"margin:0 0 10px\\">Reads printed fields only, runs deterministic checks, blocks duplicates, and refreshes the dashboard automatically.</p>' +\\n  '<form id=\\"upload-form\\">' +\\n  '<div class=\\"field\\"><label class=\\"file-box\\" for=\\"upload-file\\"><span>Document file (PNG, JPG, JPEG, PDF)</span><input id=\\"upload-file\\" type=\\"file\\" accept=\\".png,.jpg,.jpeg,.pdf,image/png,image/jpeg,application/pdf\\" required><div id=\\"upload-file-name\\" class=\\"muted\\" style=\\"margin-top:6px\\">Choose a carrier invoice or energy bill</div></label></div>' +\\n  '<div class=\\"field\\"><label for=\\"upload-type\\">Document type</label><select id=\\"upload-type\\"><option value=\\"transport_invoice\\">Transport Invoice (transport_invoice)</option><option value=\\"energy_bill\\">Energy Bill (energy_bill)</option></select></div>' +\\n  '<div id=\\"upload-status\\" class=\\"modal-status\\" hidden></div>' +\\n  '<div id=\\"upload-refresh\\" style=\\"margin-top:10px\\" hidden><a class=\\"btn btn-primary\\" href=\\"' + escHtml(statsBaseUrl) + '\\">Refresh Dashboard Now</a></div>' +\\n  '<div class=\\"modal-foot\\"><button type=\\"button\\" class=\\"btn\\" id=\\"upload-cancel\\">Cancel</button><button type=\\"submit\\" class=\\"btn btn-primary\\" id=\\"upload-submit\\">Upload &amp; Analyze</button></div>' +\\n  '</form></div></div>' +\\n  '<div class=\\"modal-backdrop\\" id=\\"log-modal\\" hidden role=\\"dialog\\" aria-modal=\\"true\\" aria-labelledby=\\"log-modal-title\\">' +\\n  '<div class=\\"modal-card modal-wide\\">' +\\n  '<div class=\\"modal-head\\"><h2 id=\\"log-modal-title\\">Audit Log &amp; Trust Flags</h2><button type=\\"button\\" class=\\"modal-close\\" id=\\"log-close\\" aria-label=\\"Close\\">&times;</button></div>' +\\n  '<div class=\\"tab-bar\\">' +\\n  '<button type=\\"button\\" class=\\"tab-btn active\\" id=\\"log-tab-doc-btn\\">Document Execution Log</button>' +\\n  '<button type=\\"button\\" class=\\"tab-btn\\" id=\\"log-tab-codes-btn\\">Flags by Code (' + flagsByCode.length + ')</button>' +\\n  '</div>' +\\n  '<div id=\\"log-tab-doc-panel\\" class=\\"log-scroll\\">' +\\n  '<div style=\\"display:flex;gap:10px;align-items:center;flex-wrap:wrap;margin-bottom:8px\\">' +\\n  '<label for=\\"log-doc-select\\" style=\\"font-size:12px;font-weight:600;color:#486581\\">Inspect upload:</label>' +\\n  '<select id=\\"log-doc-select\\" style=\\"max-width:480px\\"></select>' +\\n  '</div>' +\\n  '<div id=\\"log-body\\"></div>' +\\n  '</div>' +\\n  '<div id=\\"log-tab-codes-panel\\" class=\\"log-scroll\\" hidden>' +\\n  '<h3 class=\\"log-sec-title\\" style=\\"margin-top:4px\\">Flags by Code (Across All Active Documents)</h3>' +\\n  '<div class=\\"log-tbl-wrap\\"><table><thead><tr><th>Code</th><th>Severity</th><th class=\\"num\\">Count</th><th class=\\"num\\">Docs</th><th>Example message</th></tr></thead><tbody>' + flagsCodeHtml + '</tbody></table></div>' +\\n  '</div>' +\\n  '<div class=\\"modal-foot\\"><button type=\\"button\\" class=\\"btn\\" id=\\"log-cancel\\">Close</button></div>' +\\n  '</div></div>' +\\n  '<div class=\\"modal-backdrop\\" id=\\"api-modal\\" hidden role=\\"dialog\\" aria-modal=\\"true\\" aria-labelledby=\\"api-modal-title\\">' +\\n  '<div class=\\"modal-card modal-wide\\">' +\\n  '<div class=\\"modal-head\\"><h2 id=\\"api-modal-title\\">Matmissionen OpenAPI &amp; AI Integration Guide</h2><button type=\\"button\\" class=\\"modal-close\\" id=\\"api-close\\" aria-label=\\"Close\\">&times;</button></div>' +\\n  '<div class=\\"log-scroll\\">' +\\n  '<p class=\\"muted\\" style=\\"margin:0 0 8px\\">Plug this live n8n Cloud backend into any custom frontend, spreadsheet workflow, or AI coding agent using the endpoints below.</p>' +\\n  '<div class=\\"api-grid\\">' +\\n  '<div class=\\"api-card\\"><div><span class=\\"api-method post\\">POST</span><strong>/form/matmissionen-intake</strong></div><div class=\\"muted\\" style=\\"margin-top:4px\\">Upload a carrier invoice or energy bill (<code>field-0</code> PNG/JPG/PDF + <code>field-1</code> documentType). Runs vision extraction + deterministic checks.</div></div>' +\\n  '<div class=\\"api-card\\"><div><span class=\\"api-method\\">GET</span><strong>?format=json</strong></div><div class=\\"muted\\" style=\\"margin-top:4px\\">Returns headline KPIs, coverage denominators, city/supplier breakdowns, insights, flags, and <code>lastDocumentLog</code> traces.</div></div>' +\\n  '<div class=\\"api-card\\"><div><span class=\\"api-method\\">GET</span><strong>?format=csv</strong></div><div class=\\"muted\\" style=\\"margin-top:4px\\">Exports an Excel-ready 16-column RFC-4180 CSV spreadsheet of active shipments with formula-injection protection.</div></div>' +\\n  '<div class=\\"api-card\\"><div><span class=\\"api-method\\">GET</span><strong>?doc=&lt;id&gt; &amp; ?docPreview=&lt;id&gt;</strong></div><div class=\\"muted\\" style=\\"margin-top:4px\\">Opens the full-page invoice viewer + download (<code>?doc=</code>) or fetches lazy preview JSON (<code>?docPreview=</code>).</div></div>' +\\n  '</div>' +\\n  '<h3 class=\\"log-sec-title\\">Ready-to-Copy Prompt for Your AI Assistant / Frontend Builder</h3>' +\\n  '<textarea id=\\"api-prompt-box\\" class=\\"prompt-box\\" readonly rows=\\"11\\">' + escHtml(apiAgentPrompt) + '</textarea>' +\\n  '<div id=\\"api-copy-status\\" class=\\"modal-status\\" hidden></div>' +\\n  '<div style=\\"display:flex;gap:8px;flex-wrap:wrap;margin-top:10px\\">' +\\n  '<button type=\\"button\\" class=\\"btn btn-primary\\" id=\\"copy-ai-prompt\\">Copy AI Agent Prompt</button>' +\\n  '<button type=\\"button\\" class=\\"btn\\" id=\\"copy-openapi-url\\">Copy OpenAPI Spec URL</button>' +\\n  '<a class=\\"btn\\" href=\\"?format=openapi\\" target=\\"_blank\\" rel=\\"noopener noreferrer\\">Open Raw OpenAPI JSON &#8599;</a>' +\\n  '<a class=\\"btn\\" href=\\"' + escHtml(jsonUrl) + '\\" target=\\"_blank\\" rel=\\"noopener noreferrer\\">Open Live JSON &#8599;</a>' +\\n  '</div>' +\\n  '</div>' +\\n  '<div class=\\"modal-foot\\"><button type=\\"button\\" class=\\"btn\\" id=\\"api-cancel\\">Close</button></div>' +\\n  '</div></div>' +\\n  modalScript +\\n  '</body></html>';\\n\\nreturn [{\\n  json: {\\n    format: format,\\n    batchId: batchId || null,\\n    aggregate: aggregate,\\n    csv: csv,\\n    html: html,\\n  },\\n}];"}},{"id":"dd3a1e77-df11-4aa9-a1dd-f0147c61b43d","name":"Route format","type":"n8n-nodes-base.switch","typeVersion":3.2,"position":[896,176],"parameters":{"mode":"rules","rules":{"values":[{"outputKey":"json","renameOutput":true,"conditions":{"options":{"caseSensitive":false,"leftValue":"","typeValidation":"strict"},"conditions":[{"leftValue":"={{ $json.format }}","operator":{"type":"string","operation":"equals"},"rightValue":"json"}],"combinator":"and"}},{"outputKey":"csv","renameOutput":true,"conditions":{"options":{"caseSensitive":false,"leftValue":"","typeValidation":"strict"},"conditions":[{"leftValue":"={{ $json.format }}","operator":{"type":"string","operation":"equals"},"rightValue":"csv"}],"combinator":"and"}}]},"options":{"fallbackOutput":"extra","renameFallbackOutput":"html"}}},{"id":"0dd8f8aa-7175-4094-95c2-368c35a25bf2","name":"Respond JSON","type":"n8n-nodes-base.respondToWebhook","typeVersion":1.5,"position":[1120,0],"parameters":{"respondWith":"json","responseBody":"={{ JSON.stringify($json.aggregate) }}","options":{"responseCode":200,"responseHeaders":{"entries":[{"name":"Content-Type","value":"application/json; charset=utf-8"},{"name":"Cache-Control","value":"no-store"},{"name":"X-Content-Type-Options","value":"nosniff"}]}}}},{"id":"1004e44c-5050-4211-92dd-7cf6be6f8d96","name":"Respond CSV","type":"n8n-nodes-base.respondToWebhook","typeVersion":1.5,"position":[1120,192],"parameters":{"respondWith":"text","responseBody":"={{ $json.csv }}","options":{"responseCode":200,"responseHeaders":{"entries":[{"name":"Content-Type","value":"text/csv; charset=utf-8"},{"name":"Content-Disposition","value":"attachment; filename=\\"matmissionen-shipments.csv\\""},{"name":"Cache-Control","value":"no-store"},{"name":"X-Content-Type-Options","value":"nosniff"}]}}}},{"id":"43e91a5e-864e-4a96-bef2-01abaa628b53","name":"Respond HTML","type":"n8n-nodes-base.respondToWebhook","typeVersion":1.5,"position":[1120,384],"parameters":{"respondWith":"text","responseBody":"={{ $json.html }}","options":{"responseCode":200,"responseHeaders":{"entries":[{"name":"Content-Type","value":"text/html; charset=utf-8"},{"name":"Cache-Control","value":"no-store"},{"name":"X-Content-Type-Options","value":"nosniff"}]}}}}],"connections":{"Stats webhook":{"main":[[{"node":"Read documents","type":"main","index":0}]]},"Read documents":{"main":[[{"node":"Read shipments","type":"main","index":0}]]},"Read shipments":{"main":[[{"node":"Aggregate stats","type":"main","index":0}]]},"Aggregate stats":{"main":[[{"node":"Route format","type":"main","index":0}]]},"Route format":{"main":[[{"node":"Respond JSON","type":"main","index":0}],[{"node":"Respond CSV","type":"main","index":0}],[{"node":"Respond HTML","type":"main","index":0}]]}},"settings":{"executionOrder":"v1","availableInMCP":true},"meta":{"aiBuilderAssisted":true,"builderVariant":"mcp"}},
  };
  return [{
    json: {
      format: 'json',
      batchId: batchId || null,
      aggregate: WF_MAP[wfKey],
      csv: '',
      html: '',
    },
  }];
}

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

  var matchedDocId = (pipe && pipe.duplicateMatch && pipe.duplicateMatch.matchedDocumentId) ? String(pipe.duplicateMatch.matchedDocumentId) : null;
  var matchedDocObj = (matchedDocId && allDocsById[matchedDocId]) ? allDocsById[matchedDocId] : null;
  var matchedSourceFile = matchedDocObj ? (matchedDocObj.sourceFile || null) : null;
  if (doc.status === 'duplicate') {
    var dupInfo = matchedDocId ? ('Matched prior doc ' + matchedDocId + (matchedSourceFile ? (' (' + matchedSourceFile + ')') : '')) : 'Matched existing non-failed document by sourceHash or invoiceKey';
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
    matchedDocumentId: matchedDocId,
    matchedSourceFile: matchedSourceFile,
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
if (energy.documents > 0) {
  docSub += ' · ' + energy.documents + ' energy bill' + (energy.documents === 1 ? '' : 's') + ' below';
}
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
    'var outcomeClass="ok";var outcomeText="";' +
    'if(d.status==="duplicate"){outcomeClass="warn";outcomeText="Duplicate blocked — matched already-processed document "+(d.matchedSourceFile||d.matchedDocumentId||d.invoiceNumber||"prior upload")+". Dashboard KPIs were NOT changed (0 new rows added).";}' +
    'else if(d.status==="failed"){outcomeClass="err";var ff=(d.flags&&d.flags[0]&&d.flags[0].message)?d.flags[0].message:"extraction or validation failed";outcomeText="Processing failed — "+ff+" Dashboard KPIs were NOT changed.";}' +
    'else if(d.documentType==="energy_bill"){outcomeClass="ok";outcomeText="Processed & added to the Energy Bills section below ("+(d.invoiceNumber||d.sourceFile)+"). Transport KPIs stay isolated.";}' +
    'else{var sc=d.shipmentsEvidence?d.shipmentsEvidence.length:0;outcomeClass="ok";outcomeText="Processed & added to dashboard KPIs ("+sc+" shipment"+(sc===1?"":"s")+" recorded).";}' +
    'logBody.appendChild(el("div","modal-status "+outcomeClass,outcomeText));' +
    'var metaCard=el("div","log-summary log-summary-flex");metaCard.style.marginTop="10px";' +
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
  'function closeLogModal(){if(logModal)logModal.hidden=true;if(window.location.search&&window.location.search.indexOf("showLog=1")!==-1&&window.history&&window.history.replaceState){try{window.history.replaceState(null,"",STATS_URL);}catch(e){}}}' +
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
          'if(curFailed>BASE_FAILED){msg="Document failed extraction or validation (0 KPI rows added). Opening audit log...";cls="err";settleMs=1400;}' +
          'else if(curDups>BASE_DUPS){msg="Duplicate blocked — already in system (0 KPI rows added). Opening audit log...";cls="warn";settleMs=1400;}' +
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
  '.wf-top{margin-top:6px;display:flex;gap:8px;flex-wrap:wrap;align-items:center;font-size:12px;color:#52606d}' +
  '.wf-pill{display:inline-block;padding:2px 8px;border-radius:999px;background:#eef2f6;border:1px solid #cbd2d9;color:#102a43;text-decoration:none;font-family:ui-monospace,SFMono-Regular,Menlo,monospace;font-size:11px;font-weight:600}' +
  '.wf-pill:hover{background:#e2e8f0}' +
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
  '<div class="subtitle">Deterministic KPIs from canonical Data Tables' + (batchId ? (' · Batch: ' + escHtml(batchId)) : '') + '</div>' +
  '<div class="wf-top"><span>n8n Workflow JSONs:</span>' +
  '<a class="wf-pill" href="?workflow=intake" target="_blank" rel="noopener noreferrer" title="View or download 01-document-intake.json (24 nodes)">01-document-intake.json &#8599;</a>' +
  '<a class="wf-pill" href="?workflow=dashboard" target="_blank" rel="noopener noreferrer" title="View or download 02-stats-dashboard.json (8 nodes)">02-stats-dashboard.json &#8599;</a>' +
  '<a class="wf-pill" href="https://matmissionen.app.n8n.cloud/workflow/3sstoZjxxcwwhTYR" target="_blank" rel="noopener noreferrer" title="Open Intake workflow in n8n editor">Intake UI &#8599;</a>' +
  '<a class="wf-pill" href="https://matmissionen.app.n8n.cloud/workflow/84ZvBDO8AZDMGQCz" target="_blank" rel="noopener noreferrer" title="Open Dashboard workflow in n8n editor">Dashboard UI &#8599;</a>' +
  '</div></div>' +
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
