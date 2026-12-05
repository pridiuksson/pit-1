import { workflow, node, trigger, expr, ifElse, switchCase, newCredential } from '@n8n/workflow-sdk';

// ---------------------------------------------------------------------------
// 01-document-intake
// Form upload -> config-driven vision extraction -> deterministic validation
// -> duplicate check -> documents + shipments Data Tables.
// ---------------------------------------------------------------------------

const form = trigger({
  type: 'n8n-nodes-base.formTrigger',
  version: 2.8,
  config: {
    name: 'Upload invoice',
    parameters: {
      formTitle: 'Matmissionen invoice intake',
      formDescription: 'Upload a transport invoice (PNG, JPG, or PDF). The workflow reads it, checks it, and flags anything it cannot trust.',
      formFields: {
        values: [
          {
            fieldLabel: 'Invoice file',
            fieldName: 'data',
            fieldType: 'file',
            multipleFiles: false,
            acceptFileTypes: 'png,jpg,jpeg,pdf',
            requiredField: true,
          },
          {
            fieldLabel: 'Document type',
            fieldName: 'documentType',
            fieldType: 'dropdown',
            fieldOptions: {
              values: [{ option: 'transport_invoice' }, { option: 'energy_bill' }],
            },
            defaultValue: 'transport_invoice',
            requiredField: true,
          },
        ],
      },
      responseMode: 'onReceived',
      options: {
        path: 'matmissionen-intake',
        respondWithOptions: {
          values: {
            respondWith: 'text',
            formSubmittedText:
              'Invoice received. Processing it now. Open the Matmissionen Data Tables to see the result and any flags.',
          },
        },
      },
    },
  },
});

const prepare = node({
  type: 'n8n-nodes-base.code',
  version: 2,
  config: {
    name: 'Prepare file',
    parameters: {
      mode: 'runOnceForAllItems',
      language: 'javaScript',
      jsCode: `const crypto = require('crypto');
const item = $input.first();
const bin = item.binary.data;
const buffer = await this.helpers.getBinaryDataBuffer(0, 'data');
const sourceHash = crypto.createHash('sha256').update(buffer).digest('hex');
return [{
  json: {
    ...item.json,
    sourceFile: bin.fileName || 'unknown',
    mimeType: bin.mimeType || 'application/octet-stream',
    fileSize: buffer.length,
    sourceHash,
    documentTypeHint: item.json.documentType || 'transport_invoice',
  },
  binary: { data: bin },
}];`,
    },
  },
});

const getDocType = node({
  type: 'n8n-nodes-base.dataTable',
  version: 1.1,
  config: {
    name: 'Get document type',
    alwaysOutputData: true,
    parameters: {
      resource: 'row',
      operation: 'get',
      dataTableId: { __rl: true, mode: 'id', value: '2RYCzXgNBlaSoNC8' },
      matchType: 'allConditions',
      filters: {
        conditions: [
          { keyName: 'typeKey', condition: 'eq', keyValue: expr('{{ $json.documentTypeHint }}') },
        ],
      },
      returnAll: false,
      limit: 1,
    },
  },
});

const promptConfig = node({
  type: 'n8n-nodes-base.code',
  version: 2,
  config: {
    name: 'Prompt config',
    parameters: {
      mode: 'runOnceForAllItems',
      language: 'javaScript',
      jsCode: `const meta = $('Prepare file').first().json;
const bin = $('Prepare file').first().binary;
const row = $input.first().json;
const ADDENDUM = '\n\nAdditional rules:\n- Company is the customer/ordering party (Kund / Avsändare / Från), not the delivery site. Do not use a delivery-site name (e.g. "Örebro Stadsmission") as company. Use the printed customer (e.g. "Stockholms Stadsmission"). Never invent or combine a city with Stadsmission/Matmissionen/Matcentralen; if no customer/sender is printed, set company null.\n- Ignore colored annotation labels (red "Supplier A"/"Supplier B"/"Supplier C") completely; they are not part of the document and must never populate company, issuer, bookedAt, reference, service, or any other field.';
if (!row || !row.typeKey) {
  return [{
    json: {
      ...meta,
      configError: 'UNKNOWN_DOCUMENT_TYPE',
      prompt: '',
      schemaObject: null,
      requiredFields: null,
      validationRules: null,
      documentType: meta.documentTypeHint || null,
    },
    binary: bin,
  }];
}
return [{
  json: {
    ...meta,
    prompt: String(row.prompt || '') + ADDENDUM,
    schemaObject: row.schema_object,
    requiredFields: row.requiredFields_object,
    validationRules: row.validationRules_object,
    documentType: row.typeKey,
  },
  binary: bin,
}];`,
    },
  },
});

const routeMedia = switchCase({
  version: 3.2,
  config: {
    name: 'Route by media type',
    parameters: {
      rules: {
        values: [
          {
            outputKey: 'image',
            conditions: {
              options: { caseSensitive: false, leftValue: '', typeValidation: 'strict' },
              conditions: [
                {
                  leftValue: expr('{{ $binary.data.mimeType }}'),
                  operator: { type: 'string', operation: 'startsWith' },
                  rightValue: 'image/',
                },
              ],
              combinator: 'and',
            },
          },
          {
            outputKey: 'pdf',
            conditions: {
              options: { caseSensitive: false, leftValue: '', typeValidation: 'strict' },
              conditions: [
                {
                  leftValue: expr('{{ $binary.data.mimeType }}'),
                  operator: { type: 'string', operation: 'equals' },
                  rightValue: 'application/pdf',
                },
              ],
              combinator: 'and',
            },
          },
        ],
      },
      options: { fallbackOutput: 'extra', renameFallbackOutput: 'unsupported' },
    },
  },
});

const imageInfo = node({
  type: 'n8n-nodes-base.editImage',
  version: 2,
  config: {
    name: 'Image size',
    parameters: {
      operation: 'information',
      dataPropertyName: 'data',
    },
  },
});

const upscaleFull = node({
  type: 'n8n-nodes-base.editImage',
  version: 2,
  config: {
    name: 'Upscale full',
    parameters: {
      operation: 'resize',
      dataPropertyName: 'data',
      width: 200,
      height: 200,
      resizeOption: 'percent',
      options: { destinationKey: 'full', format: 'png' },
    },
  },
});

const cropLeft = node({
  type: 'n8n-nodes-base.editImage',
  version: 2,
  config: {
    name: 'Crop left columns',
    parameters: {
      operation: 'crop',
      dataPropertyName: 'full',
      width: expr('{{ Math.round($json.size.width * 2 * 0.62) }}'),
      height: expr('{{ $json.size.height * 2 }}'),
      positionX: 0,
      positionY: 0,
      options: { destinationKey: 'left', format: 'png' },
    },
  },
});

const buildVisionRequest = node({
  type: 'n8n-nodes-base.code',
  version: 2,
  config: {
    name: 'Build vision request',
    parameters: {
      mode: 'runOnceForAllItems',
      language: 'javaScript',
      jsCode: `const fullBuffer = await this.helpers.getBinaryDataBuffer(0, 'full');
const leftBuffer = await this.helpers.getBinaryDataBuffer(0, 'left');
const meta = $('Prompt config').first().json;
const prompt = String(meta.prompt || '') + '\n\nThe two images show the same document: the first is the full page, the second is a zoomed left-column crop. Use the crop to resolve small text.';
const body = {
  model: 'deepseek-v4.1-flash-1017',
  messages: [{
    role: 'user',
    content: [
      { type: 'text', text: prompt },
      { type: 'image_url', image_url: { url: 'data:image/png;base64,' + fullBuffer.toString('base64') } },
      { type: 'image_url', image_url: { url: 'data:image/png;base64,' + leftBuffer.toString('base64') } },
    ],
  }],
  response_format: { type: 'json_object' },
  temperature: 0,
  max_tokens: 8192,
  chat_template_kwargs: { enable_thinking: false },
};
return [{ json: { ...meta, requestBody: body } }];`,
    },
  },
});

const analyzeDeepSeek = node({
  type: 'n8n-nodes-base.httpRequest',
  version: 4.5,
  config: {
    name: 'Analyze with DeepSeek',
    parameters: {
      method: 'POST',
      url: 'https://chat-ai.academiccloud.de/v1/chat/completions',
      authentication: 'genericCredentialType',
      genericAuthType: 'httpTemplatedCustomAuth',
      sendHeaders: true,
      specifyHeaders: 'keypair',
      headerParameters: {
        parameters: [{ name: 'Content-Type', value: 'application/json' }],
      },
      sendBody: true,
      contentType: 'json',
      specifyBody: 'json',
      jsonBody: expr('{{ $json.requestBody }}'),
      options: {
        response: {
          response: { responseFormat: 'json' },
        },
      },
    },
    credentials: { httpTemplatedCustomAuth: newCredential('Academic Cloud') },
  },
});

const analyzePdf = node({
  type: '@n8n/n8n-nodes-langchain.anthropic',
  version: 1,
  config: {
    name: 'Analyze PDF',
    parameters: {
      resource: 'document',
      operation: 'analyze',
      inputType: 'binary',
      binaryPropertyName: 'data',
      modelId: {
        __rl: true,
        mode: 'id',
        value: 'claude-sonnet-5',
        cachedResultName: 'Claude Sonnet 5',
      },
      text: expr('{{ $json.prompt }}'),
      simplify: true,
      options: { maxTokens: 8192 },
    },
  },
});

const parseExtraction = node({
  type: 'n8n-nodes-base.code',
  version: 2,
  config: {
    name: 'Parse extraction',
    parameters: {
      mode: 'runOnceForEachItem',
      language: 'javaScript',
      jsCode: `const raw =
  ($json.choices && $json.choices[0] && $json.choices[0].message && $json.choices[0].message.content) ||
  ($json.content && $json.content[0] && $json.content[0].text) ||
  '';
let text = String(raw).trim();
text = text.replace(/^\\x60{3}(?:json)?\\s*/i, '').replace(/\\x60{3}\\s*$/, '').trim();
const start = text.indexOf('{');
const end = text.lastIndexOf('}');
if (start !== -1 && end > start) text = text.slice(start, end + 1);
const meta = $('Prompt config').first().json;
let extraction = null;
let parseError = null;
if (!text) {
  parseError = 'The vision model returned an empty message. Raw response: ' + JSON.stringify($json).slice(0, 1000);
} else {
  try { extraction = JSON.parse(text); } catch (e) { parseError = String(e.message || e); }
}
return { json: { meta, extraction, parseError, rawText: text || JSON.stringify($json).slice(0, 1000) } };`,
    },
  },
});

const validate = node({
  type: 'n8n-nodes-base.code',
  version: 2,
  config: {
    name: 'Validate and build rows',
    parameters: {
      mode: 'runOnceForAllItems',
      language: 'javaScript',
      jsCode: `const input = $input.first().json;
const meta = input.meta || {};
const extraction = input.extraction || {};
const parseError = input.parseError || null;

const num = (v) => {
  if (typeof v === 'number' && isFinite(v)) return v;
  if (typeof v === 'string' && v.trim() !== '') {
    const n = Number(v.replace(/\\s/g, '').replace(',', '.'));
    if (isFinite(n)) return n;
  }
  return null;
};
const numOrNull = (v) => { const n = num(v); return n === null ? null : n; };
const normCity = (v) => {
  if (!v) return null;
  let s = String(v).split('/')[0].trim();
  s = s.replace(/\\s+(Stadsmission|Matmissionen|Matcentralen).*$/i, '').trim();
  return s || null;
};
const normDate = (v) => {
  if (!v) return null;
  const s = String(v).trim();
  if (/^\\d{4}-\\d{2}-\\d{2}$/.test(s)) return s;
  if (/^\\d{6}$/.test(s)) return '20' + s.slice(0, 2) + '-' + s.slice(2, 4) + '-' + s.slice(4, 6);
  return null;
};
const fromRef = (ref) => {
  if (!ref) return null;
  const m = String(ref).match(/Mm\\s+([^\\s,]+)/i);
  return m ? normCity(m[1]) : null;
};
const cityNoise = new Set(['MATCENTRALEN', 'MATMISSIONEN', 'MATMISSION', 'LOM', 'AB', 'STADSMISSION', 'SVERIGE', 'SUPPLIER', 'HAULER', 'TRANSPORT', 'LOGISTIK', 'KUND', 'AVSANDARE', 'MOTTAGARE', 'FRAN', 'TILL', 'OCH']);
const cityFromEvidence = (ev) => {
  if (!ev || !ev.fromTo) return null;
  const parts = String(ev.fromTo).split('/');
  if (parts.length < 2) return null;
  const tokens = parts[0].toUpperCase().replace(/[^A-ZÅÄÖ0-9 -]/g, ' ').split(/\\s+/).filter(Boolean);
  const candidates = tokens.filter(t => !cityNoise.has(t) && t.length >= 4 && !/^\\d+$/.test(t));
  return candidates.length ? candidates[candidates.length - 1] : null;
};
const titleCity = (c) => c ? c.charAt(0).toUpperCase() + c.slice(1).toLowerCase() : null;
const daysBetween = (a, b) => Math.abs((new Date(a).getTime() - new Date(b).getTime()) / 86400000);
const flag = (arr, code, severity, field, message, evidence) => {
  arr.push({ code, severity, field: field || null, message, evidence: evidence || null });
};

const sourceHash = meta.sourceHash || 'unknown';
const documentId = sourceHash.slice(0, 16);
const invoiceNumber = extraction.invoiceNumber || null;
const issuer = extraction.issuer || null;
const invoiceKey = (issuer || 'unknown') + '|' + (invoiceNumber || sourceHash);
const documentType = meta.documentType || 'transport_invoice';
const documentConfidence = numOrNull(extraction.documentConfidence);

if (parseError) {
  const flags = [];
  flag(flags, 'EXTRACTION_PARSE_FAILED', 'error', 'document',
    'Could not parse the extraction for ' + (meta.sourceFile || 'the document') + '. The model returned text that is not valid JSON.',
    String(input.rawText || '').slice(0, 500));
  return [{ json: {
    documentRow: {
      documentId, documentType, sourceFile: meta.sourceFile || null, sourceHash, invoiceKey,
      batchId: meta.batchId || null, issuer: null, invoiceNumber: null, invoiceDate: null, currency: null,
      printedTotalExVat: null, printedTotalIncVat: null, shipmentCount: 0, totalPallets: null,
      totalHaulingWeightKg: null, confidence: 0, status: 'failed',
      flags_object: JSON.stringify(flags),
      rawExtraction_object: JSON.stringify({ parseError, rawText: input.rawText || '' }),
    },
    shipmentRows: [],
  } }];
}

const docFlags = [];
if (!invoiceNumber) flag(docFlags, 'INVOICE_NUMBER_MISSING', 'error', 'invoiceNumber',
  'The invoice number is missing from ' + (meta.sourceFile || 'the document') + '.', null);
if (!extraction.invoiceDate) flag(docFlags, 'INVOICE_DATE_MISSING', 'warning', 'invoiceDate',
  'Invoice ' + (invoiceNumber || meta.sourceFile || '') + ' has no invoice date printed.', null);
if (!issuer) flag(docFlags, 'ISSUER_NOT_FOUND', 'warning', 'issuer',
  'Invoice ' + (invoiceNumber || meta.sourceFile || '') + ': the issuer/carrier is not printed, so Booked at cannot be filled.', null);
if (extraction.printedTotalExVat == null && extraction.printedTotalIncVat == null) flag(docFlags, 'INVOICE_TOTAL_MISSING', 'warning', 'printedTotalExVat',
  'Invoice ' + (invoiceNumber || meta.sourceFile || '') + ' has no invoice-level total printed.', null);

const rawShipments = Array.isArray(extraction.shipments) ? extraction.shipments : [];
const shipmentRows = rawShipments.map((s, idx) => {
  const sFlags = [];
  const shipmentId = s.shipmentId || null;
  const shipmentDate = normDate(s.shipmentDate);
  let fromCity = normCity(s.fromCity) || fromRef(s.reference);
  const toCity = normCity(s.toCity);
  const evidenceCity = cityFromEvidence(s.evidence);
  if (evidenceCity && fromCity && String(normCity(fromCity)).toUpperCase() !== evidenceCity) {
    const candidate = titleCity(evidenceCity);
    flag(sFlags, 'FROM_CITY_CORRECTED_FROM_EVIDENCE', 'warning', 'fromCity',
      'Shipment ' + (idx + 1) + ': extracted origin "' + fromCity + '" contradicts the printed evidence "' + s.evidence.fromTo + '"; using "' + candidate + '".', s.evidence.fromTo);
    fromCity = candidate;
  }
  const company = s.company || null;
  const bookedAt = s.bookedAt || null;
  const haulageContractor = s.haulageContractor || null;
  const pallets = numOrNull(s.pallets);
  const grossWeightKg = numOrNull(s.grossWeightKg);
  const haulingWeightKg = numOrNull(s.haulingWeightKg);
  const printedTotal = numOrNull(s.printedTotal);
  const priceBasis = s.priceBasis || 'unknown';
  let priceExVat = numOrNull(s.priceExVat);
  let priceIncVat = numOrNull(s.priceIncVat);
  let vatRate = numOrNull(s.vatRate);
  if (vatRate !== null && vatRate > 1) vatRate = vatRate / 100;
  if (priceExVat === null && priceBasis === 'unknown' && printedTotal !== null) priceExVat = printedTotal;
  if (priceExVat === null && priceBasis === 'ex_vat' && printedTotal !== null) priceExVat = printedTotal;
  if (priceIncVat === null && priceExVat !== null && vatRate !== null) priceIncVat = Math.round(priceExVat * (1 + vatRate) * 100) / 100;
  const pricePerPalletExVat = (priceExVat !== null && pallets) ? Math.round((priceExVat / pallets) * 100) / 100 : null;
  const pricePerKgExVat = (priceExVat !== null && haulingWeightKg) ? Math.round((priceExVat / haulingWeightKg) * 10000) / 10000 : null;
  const shipmentKey = invoiceKey + '|' + (shipmentId || [shipmentDate, fromCity, toCity, pallets, haulingWeightKg, printedTotal].join('|'));

  if (!shipmentDate) flag(sFlags, 'DATE_MISSING', 'warning', 'shipmentDate', 'Shipment ' + (idx + 1) + ' has no shipment date.', null);
  if (!company) flag(sFlags, 'COMPANY_MISSING', 'warning', 'company', 'Shipment ' + (idx + 1) + ' has no sender/company.', null);
  if (!fromCity) flag(sFlags, 'CITY_MISSING', 'warning', 'fromCity', 'Shipment ' + (idx + 1) + ' (' + (toCity || 'unknown destination') + ') has no origin city; it is not guessed.', null);
  if (!toCity) flag(sFlags, 'CITY_MISSING', 'warning', 'toCity', 'Shipment ' + (idx + 1) + ' has no destination city.', null);
  if (!pallets) flag(sFlags, 'PALLETS_MISSING', 'error', 'pallets', 'Shipment ' + (idx + 1) + ' has no pallet count.', null);
  if (pallets !== null && pallets <= 0) flag(sFlags, 'ZERO_OR_NEGATIVE', 'error', 'pallets', 'Shipment ' + (idx + 1) + ' has a non-positive pallet count.', null);
  if (haulingWeightKg === null && grossWeightKg === null) flag(sFlags, 'WEIGHT_MISSING', 'warning', 'haulingWeightKg', 'Shipment ' + (idx + 1) + ' has no weight, so cost per kg cannot be calculated.', null);
  if (priceExVat === null) flag(sFlags, 'PRICE_MISSING', 'error', 'priceExVat', 'Shipment ' + (idx + 1) + ' has no usable price.', null);
  if (priceBasis === 'ambiguous') flag(sFlags, 'VAT_AMBIGUOUS', 'warning', 'priceExVat', 'Shipment ' + (idx + 1) + ': VAT is shown but the printed total equals the price. It is not clear whether the price includes VAT.', null);
  if (priceBasis === 'unknown') flag(sFlags, 'VAT_MISSING', 'warning', 'priceExVat', 'Shipment ' + (idx + 1) + ': no VAT information is printed; price including VAT cannot be derived.', null);
  if (!bookedAt) flag(sFlags, 'BOOKED_AT_MISSING', 'warning', 'bookedAt', 'Shipment ' + (idx + 1) + ': no carrier/issuer is printed for Booked at.', null);
  if (!haulageContractor) flag(sFlags, 'HAULIER_MISSING', 'warning', 'haulageContractor', 'Shipment ' + (idx + 1) + ': no haulage contractor is printed.', null);
  if (printedTotal === null) flag(sFlags, 'SHIPMENT_TOTAL_MISSING', 'error', 'printedTotal', 'Shipment ' + (idx + 1) + ': the shipment total is not printed and could not be derived from printed line amounts.', null);
  if (pricePerKgExVat !== null && (pricePerKgExVat > 10 || pricePerKgExVat < 0.1)) flag(sFlags, 'ODD_VALUE', 'warning', 'pricePerKgExVat', 'Shipment ' + (idx + 1) + ': price per kg is ' + pricePerKgExVat + ' SEK, outside the expected range.', null);
  if (pricePerPalletExVat !== null && (pricePerPalletExVat > 5000 || pricePerPalletExVat < 50)) flag(sFlags, 'ODD_VALUE', 'warning', 'pricePerPalletExVat', 'Shipment ' + (idx + 1) + ': price per pallet is ' + pricePerPalletExVat + ' SEK, outside the expected range.', null);
  if (company && String(company).toLowerCase().indexOf('matcentralen') !== -1) flag(sFlags, 'CUSTOMER_MISMATCH', 'warning', 'company', 'Shipment ' + (idx + 1) + ' uses Matcentralen, not Matmissionen. Confirm it belongs to this invoice.', null);

  return {
    documentId, shipmentKey, shipmentId, shipmentDate, company, fromCity, toCity, bookedAt, haulageContractor,
    pallets, grossWeightKg, haulingWeightKg, priceExVat, priceIncVat, vatRate, pricePerPalletExVat, pricePerKgExVat,
    reference: s.reference || null, service: s.service || null, temperature: s.temperature || null,
    volumeM3: numOrNull(s.volumeM3), co2Kg: numOrNull(s.co2Kg), confidence: numOrNull(s.confidence) || 0,
    status: sFlags.some(f => f.severity === 'error') ? 'needs_review' : 'accepted',
    flags: sFlags,
  };
});

const dates = shipmentRows.map(s => s.shipmentDate).filter(Boolean).sort();
const medianDate = dates.length ? dates[Math.floor(dates.length / 2)] : null;
if (medianDate) {
  for (const s of shipmentRows) {
    if (s.shipmentDate && daysBetween(s.shipmentDate, medianDate) > 90) {
      flag(s.flags, 'DATE_CLUSTER_OUTLIER', 'warning', 'shipmentDate',
        'Shipment ' + (s.shipmentId || 'row') + ' is dated ' + s.shipmentDate + ', more than 90 days from the other shipments on this invoice.', null);
      if (s.status === 'accepted') s.status = 'needs_review';
    }
  }
}

const allFlags = docFlags.concat(...shipmentRows.map(s => s.flags.map(f => ({ ...f, shipmentId: s.shipmentId }))));
const hasError = allFlags.some(f => f.severity === 'error');
const hasAmbiguousVat = allFlags.some(f => f.code === 'VAT_AMBIGUOUS');
const lowConfidence = documentConfidence !== null && documentConfidence < 0.7;
const status = (hasError || hasAmbiguousVat || lowConfidence) ? 'needs_review' : 'accepted';
const totalPallets = shipmentRows.reduce((sum, s) => sum + (s.pallets || 0), 0);
const totalHaulingWeightKg = shipmentRows.reduce((sum, s) => sum + (s.haulingWeightKg || 0), 0);

const documentRow = {
  documentId, documentType, sourceFile: meta.sourceFile || null, sourceHash, invoiceKey,
  batchId: meta.batchId || null, issuer, invoiceNumber, invoiceDate: normDate(extraction.invoiceDate),
  currency: extraction.currency || null,
  printedTotalExVat: numOrNull(extraction.printedTotalExVat),
  printedTotalIncVat: numOrNull(extraction.printedTotalIncVat),
  shipmentCount: shipmentRows.length, totalPallets, totalHaulingWeightKg,
  confidence: documentConfidence, status,
  flags_object: JSON.stringify(allFlags),
  rawExtraction_object: JSON.stringify(extraction),
};

return [{ json: { documentRow, shipmentRows: shipmentRows.map(s => ({
  documentId: s.documentId, shipmentKey: s.shipmentKey, shipmentId: s.shipmentId, shipmentDate: s.shipmentDate,
  company: s.company, fromCity: s.fromCity, toCity: s.toCity, bookedAt: s.bookedAt, haulageContractor: s.haulageContractor,
  pallets: s.pallets, grossWeightKg: s.grossWeightKg, haulingWeightKg: s.haulingWeightKg, priceExVat: s.priceExVat,
  priceIncVat: s.priceIncVat, vatRate: s.vatRate, pricePerPalletExVat: s.pricePerPalletExVat, pricePerKgExVat: s.pricePerKgExVat,
  reference: s.reference, service: s.service, temperature: s.temperature, volumeM3: s.volumeM3, co2Kg: s.co2Kg,
  confidence: s.confidence, status: s.status, flags_object: JSON.stringify(s.flags),
})) } }];`,
    },
  },
});

const getExisting = node({
  type: 'n8n-nodes-base.dataTable',
  version: 1.1,
  config: {
    name: 'Get existing document',
    alwaysOutputData: true,
    parameters: {
      resource: 'row',
      operation: 'get',
      dataTableId: { __rl: true, mode: 'id', value: 'HJDH1Frpj235Z3IH' },
      matchType: 'anyCondition',
      filters: {
        conditions: [
          { keyName: 'sourceHash', condition: 'eq', keyValue: expr('{{ $json.documentRow.sourceHash }}') },
          { keyName: 'invoiceKey', condition: 'eq', keyValue: expr('{{ $json.documentRow.invoiceKey }}') },
        ],
      },
      returnAll: false,
      limit: 1,
    },
  },
});

const isDuplicate = ifElse({
  version: 2.2,
  config: {
    name: 'Is duplicate?',
    parameters: {
      conditions: {
        options: { caseSensitive: true, leftValue: '', typeValidation: 'strict' },
        conditions: [
          {
            leftValue: expr('{{ $json.id ? "yes" : "" }}'),
            operator: { type: 'string', operation: 'notEmpty' },
            rightValue: '',
          },
        ],
        combinator: 'and',
      },
    },
  },
});

const handleDuplicate = node({
  type: 'n8n-nodes-base.code',
  version: 2,
  config: {
    name: 'Build duplicate row',
    parameters: {
      mode: 'runOnceForAllItems',
      language: 'javaScript',
      jsCode: `const doc = $('Validate and build rows').first().json.documentRow;
const flags = JSON.parse(doc.flags_object || '[]');
flags.push({ code: 'DUPLICATE_DOCUMENT', severity: 'error', field: 'document',
  message: 'Duplicate invoice: this file or invoice number has already been processed. It was not added to the statistics again.',
  evidence: doc.invoiceNumber || doc.sourceFile || null });
return [{ json: {
  ...doc,
  documentId: doc.documentId + '-dup-' + Date.now(),
  status: 'duplicate',
  flags_object: JSON.stringify(flags),
} }];`,
    },
  },
});

const insertDuplicate = node({
  type: 'n8n-nodes-base.dataTable',
  version: 1.1,
  config: {
    name: 'Insert duplicate',
    parameters: {
      resource: 'row',
      operation: 'insert',
      dataTableId: { __rl: true, mode: 'id', value: 'HJDH1Frpj235Z3IH' },
      columns: { mappingMode: 'autoMapInputData', value: {}, schema: [] },
    },
  },
});

const flattenDocument = node({
  type: 'n8n-nodes-base.code',
  version: 2,
  config: {
    name: 'Flatten document',
    parameters: {
      mode: 'runOnceForAllItems',
      language: 'javaScript',
      jsCode: `const doc = $('Validate and build rows').first().json.documentRow;
return [{ json: doc }];`,
    },
  },
});

const insertDocument = node({
  type: 'n8n-nodes-base.dataTable',
  version: 1.1,
  config: {
    name: 'Insert document',
    parameters: {
      resource: 'row',
      operation: 'insert',
      dataTableId: { __rl: true, mode: 'id', value: 'HJDH1Frpj235Z3IH' },
      columns: { mappingMode: 'autoMapInputData', value: {}, schema: [] },
    },
  },
});

const flattenShipments = node({
  type: 'n8n-nodes-base.code',
  version: 2,
  config: {
    name: 'Flatten shipments',
    parameters: {
      mode: 'runOnceForAllItems',
      language: 'javaScript',
      jsCode: `const rows = $('Validate and build rows').first().json.shipmentRows || [];
return rows.map(row => ({ json: row }));`,
    },
  },
});

const insertShipments = node({
  type: 'n8n-nodes-base.dataTable',
  version: 1.1,
  config: {
    name: 'Insert shipments',
    parameters: {
      resource: 'row',
      operation: 'insert',
      dataTableId: { __rl: true, mode: 'id', value: 'RCNYmk0aPPU0gNJj' },
      columns: { mappingMode: 'autoMapInputData', value: {}, schema: [] },
    },
  },
});

export default workflow('matmissionen-document-intake', 'Matmissionen document intake')
  .add(form)
  .to(prepare)
  .to(getDocType)
  .to(promptConfig)
  .to(
    routeMedia
      .onCase(0, imageInfo.to(upscaleFull.to(cropLeft.to(buildVisionRequest.to(analyzeDeepSeek.to(parseExtraction))))))
      .onCase(1, analyzePdf.to(parseExtraction)),
  )
  .to(validate)
  .to(getExisting)
  .to(
    isDuplicate
      .onTrue(handleDuplicate.to(insertDuplicate))
      .onFalse(
        flattenDocument.to(
          insertDocument.to(
            flattenShipments.to(insertShipments),
          ),
        ),
      ),
  );
