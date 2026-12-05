import { workflow, node, trigger, expr, ifElse, switchCase, newCredential } from '@n8n/workflow-sdk';

// ---------------------------------------------------------------------------
// 01-document-intake
// Form upload -> config-driven vision extraction -> deterministic validation
// -> duplicate check -> documents + shipments Data Tables.
// ---------------------------------------------------------------------------

const DOCUMENTS_SCHEMA = [
  { id: 'documentId', displayName: 'documentId', required: false, defaultMatch: false, display: true, type: 'string', canBeUsedToMatch: true },
  { id: 'documentType', displayName: 'documentType', required: false, defaultMatch: false, display: true, type: 'string', canBeUsedToMatch: true },
  { id: 'sourceFile', displayName: 'sourceFile', required: false, defaultMatch: false, display: true, type: 'string', canBeUsedToMatch: true },
  { id: 'sourceHash', displayName: 'sourceHash', required: false, defaultMatch: false, display: true, type: 'string', canBeUsedToMatch: true },
  { id: 'invoiceKey', displayName: 'invoiceKey', required: false, defaultMatch: false, display: true, type: 'string', canBeUsedToMatch: true },
  { id: 'batchId', displayName: 'batchId', required: false, defaultMatch: false, display: true, type: 'string', canBeUsedToMatch: true },
  { id: 'issuer', displayName: 'issuer', required: false, defaultMatch: false, display: true, type: 'string', canBeUsedToMatch: true },
  { id: 'invoiceNumber', displayName: 'invoiceNumber', required: false, defaultMatch: false, display: true, type: 'string', canBeUsedToMatch: true },
  { id: 'invoiceDate', displayName: 'invoiceDate', required: false, defaultMatch: false, display: true, type: 'date', canBeUsedToMatch: true },
  { id: 'currency', displayName: 'currency', required: false, defaultMatch: false, display: true, type: 'string', canBeUsedToMatch: true },
  { id: 'printedTotalExVat', displayName: 'printedTotalExVat', required: false, defaultMatch: false, display: true, type: 'number', canBeUsedToMatch: true },
  { id: 'printedTotalIncVat', displayName: 'printedTotalIncVat', required: false, defaultMatch: false, display: true, type: 'number', canBeUsedToMatch: true },
  { id: 'shipmentCount', displayName: 'shipmentCount', required: false, defaultMatch: false, display: true, type: 'number', canBeUsedToMatch: true },
  { id: 'totalPallets', displayName: 'totalPallets', required: false, defaultMatch: false, display: true, type: 'number', canBeUsedToMatch: true },
  { id: 'totalHaulingWeightKg', displayName: 'totalHaulingWeightKg', required: false, defaultMatch: false, display: true, type: 'number', canBeUsedToMatch: true },
  { id: 'confidence', displayName: 'confidence', required: false, defaultMatch: false, display: true, type: 'number', canBeUsedToMatch: true },
  { id: 'status', displayName: 'status', required: false, defaultMatch: false, display: true, type: 'string', canBeUsedToMatch: true },
  { id: 'flags_object', displayName: 'flags_object', required: false, defaultMatch: false, display: true, type: 'string', canBeUsedToMatch: true },
  { id: 'rawExtraction_object', displayName: 'rawExtraction_object', required: false, defaultMatch: false, display: true, type: 'string', canBeUsedToMatch: true },
];

const DOCUMENTS_VALUE = {
  documentId: expr('{{ $json.documentId }}'),
  documentType: expr('{{ $json.documentType }}'),
  sourceFile: expr('{{ $json.sourceFile }}'),
  sourceHash: expr('{{ $json.sourceHash }}'),
  invoiceKey: expr('{{ $json.invoiceKey }}'),
  batchId: expr('{{ $json.batchId }}'),
  issuer: expr('{{ $json.issuer }}'),
  invoiceNumber: expr('{{ $json.invoiceNumber }}'),
  invoiceDate: expr('{{ $json.invoiceDate ? $json.invoiceDate + "T12:00:00.000Z" : null }}'),
  currency: expr('{{ $json.currency }}'),
  printedTotalExVat: expr('{{ $json.printedTotalExVat }}'),
  printedTotalIncVat: expr('{{ $json.printedTotalIncVat }}'),
  shipmentCount: expr('{{ $json.shipmentCount }}'),
  totalPallets: expr('{{ $json.totalPallets }}'),
  totalHaulingWeightKg: expr('{{ $json.totalHaulingWeightKg }}'),
  confidence: expr('{{ $json.confidence }}'),
  status: expr('{{ $json.status }}'),
  flags_object: expr('{{ $json.flags_object }}'),
  rawExtraction_object: expr('{{ $json.rawExtraction_object }}'),
};

const SHIPMENTS_SCHEMA = [
  { id: 'documentId', displayName: 'documentId', required: false, defaultMatch: false, display: true, type: 'string', canBeUsedToMatch: true },
  { id: 'shipmentKey', displayName: 'shipmentKey', required: false, defaultMatch: false, display: true, type: 'string', canBeUsedToMatch: true },
  { id: 'shipmentId', displayName: 'shipmentId', required: false, defaultMatch: false, display: true, type: 'string', canBeUsedToMatch: true },
  { id: 'shipmentDate', displayName: 'shipmentDate', required: false, defaultMatch: false, display: true, type: 'date', canBeUsedToMatch: true },
  { id: 'company', displayName: 'company', required: false, defaultMatch: false, display: true, type: 'string', canBeUsedToMatch: true },
  { id: 'fromCity', displayName: 'fromCity', required: false, defaultMatch: false, display: true, type: 'string', canBeUsedToMatch: true },
  { id: 'toCity', displayName: 'toCity', required: false, defaultMatch: false, display: true, type: 'string', canBeUsedToMatch: true },
  { id: 'bookedAt', displayName: 'bookedAt', required: false, defaultMatch: false, display: true, type: 'string', canBeUsedToMatch: true },
  { id: 'haulageContractor', displayName: 'haulageContractor', required: false, defaultMatch: false, display: true, type: 'string', canBeUsedToMatch: true },
  { id: 'pallets', displayName: 'pallets', required: false, defaultMatch: false, display: true, type: 'number', canBeUsedToMatch: true },
  { id: 'grossWeightKg', displayName: 'grossWeightKg', required: false, defaultMatch: false, display: true, type: 'number', canBeUsedToMatch: true },
  { id: 'haulingWeightKg', displayName: 'haulingWeightKg', required: false, defaultMatch: false, display: true, type: 'number', canBeUsedToMatch: true },
  { id: 'priceExVat', displayName: 'priceExVat', required: false, defaultMatch: false, display: true, type: 'number', canBeUsedToMatch: true },
  { id: 'priceIncVat', displayName: 'priceIncVat', required: false, defaultMatch: false, display: true, type: 'number', canBeUsedToMatch: true },
  { id: 'vatRate', displayName: 'vatRate', required: false, defaultMatch: false, display: true, type: 'number', canBeUsedToMatch: true },
  { id: 'pricePerPalletExVat', displayName: 'pricePerPalletExVat', required: false, defaultMatch: false, display: true, type: 'number', canBeUsedToMatch: true },
  { id: 'pricePerKgExVat', displayName: 'pricePerKgExVat', required: false, defaultMatch: false, display: true, type: 'number', canBeUsedToMatch: true },
  { id: 'reference', displayName: 'reference', required: false, defaultMatch: false, display: true, type: 'string', canBeUsedToMatch: true },
  { id: 'service', displayName: 'service', required: false, defaultMatch: false, display: true, type: 'string', canBeUsedToMatch: true },
  { id: 'temperature', displayName: 'temperature', required: false, defaultMatch: false, display: true, type: 'string', canBeUsedToMatch: true },
  { id: 'volumeM3', displayName: 'volumeM3', required: false, defaultMatch: false, display: true, type: 'number', canBeUsedToMatch: true },
  { id: 'co2Kg', displayName: 'co2Kg', required: false, defaultMatch: false, display: true, type: 'number', canBeUsedToMatch: true },
  { id: 'confidence', displayName: 'confidence', required: false, defaultMatch: false, display: true, type: 'number', canBeUsedToMatch: true },
  { id: 'status', displayName: 'status', required: false, defaultMatch: false, display: true, type: 'string', canBeUsedToMatch: true },
  { id: 'flags_object', displayName: 'flags_object', required: false, defaultMatch: false, display: true, type: 'string', canBeUsedToMatch: true },
];

const SHIPMENTS_VALUE = {
  documentId: expr('{{ $json.documentId }}'),
  shipmentKey: expr('{{ $json.shipmentKey }}'),
  shipmentId: expr('{{ $json.shipmentId }}'),
  shipmentDate: expr('{{ $json.shipmentDate ? $json.shipmentDate + "T12:00:00.000Z" : null }}'),
  company: expr('{{ $json.company }}'),
  fromCity: expr('{{ $json.fromCity }}'),
  toCity: expr('{{ $json.toCity }}'),
  bookedAt: expr('{{ $json.bookedAt }}'),
  haulageContractor: expr('{{ $json.haulageContractor }}'),
  pallets: expr('{{ $json.pallets }}'),
  grossWeightKg: expr('{{ $json.grossWeightKg }}'),
  haulingWeightKg: expr('{{ $json.haulingWeightKg }}'),
  priceExVat: expr('{{ $json.priceExVat }}'),
  priceIncVat: expr('{{ $json.priceIncVat }}'),
  vatRate: expr('{{ $json.vatRate }}'),
  pricePerPalletExVat: expr('{{ $json.pricePerPalletExVat }}'),
  pricePerKgExVat: expr('{{ $json.pricePerKgExVat }}'),
  reference: expr('{{ $json.reference }}'),
  service: expr('{{ $json.service }}'),
  temperature: expr('{{ $json.temperature }}'),
  volumeM3: expr('{{ $json.volumeM3 }}'),
  co2Kg: expr('{{ $json.co2Kg }}'),
  confidence: expr('{{ $json.confidence }}'),
  status: expr('{{ $json.status }}'),
  flags_object: expr('{{ $json.flags_object }}'),
};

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
const binObj = (item && item.binary && typeof item.binary === 'object') ? item.binary : {};
const binKey = binObj.data ? 'data' : Object.keys(binObj)[0];
if (!binKey || !binObj[binKey]) {
  return [{
    json: {
      ...(item && item.json ? item.json : {}),
      configError: 'MISSING_FILE',
      sourceFile: 'missing-file',
      mimeType: 'application/octet-stream',
      fileSize: 0,
      sourceHash: 'missing-' + Date.now(),
      documentTypeHint: (item && item.json && item.json.documentType) || 'transport_invoice',
      previewDataUrl: null,
    },
  }];
}
const bin = binObj[binKey];
const buffer = await this.helpers.getBinaryDataBuffer(0, binKey);
const sourceHash = crypto.createHash('sha256').update(buffer).digest('hex');
const mimeLower = String(bin.mimeType || 'application/octet-stream').split(';')[0].trim().toLowerCase() || 'application/octet-stream';
const isPreviewableMime = /^image\\/(png|jpeg|jpg|webp|gif)$/.test(mimeLower) || mimeLower === 'application/pdf';
const previewDataUrl = (isPreviewableMime && buffer.length <= 450000)
  ? ('data:' + mimeLower + ';base64,' + buffer.toString('base64'))
  : null;
return [{
  json: {
    ...(item && item.json ? item.json : {}),
    sourceFile: bin.fileName || 'unknown',
    mimeType: mimeLower,
    fileSize: buffer.length,
    sourceHash,
    documentTypeHint: (item && item.json && item.json.documentType) || 'transport_invoice',
    previewDataUrl,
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
if (!row || !row.typeKey || row.enabled === false) {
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
    configError: meta.configError || '',
    prompt: String(row.prompt || ''),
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

const hasConfigError = ifElse({
  version: 2.2,
  config: {
    name: 'Has config error?',
    parameters: {
      conditions: {
        options: { caseSensitive: true, leftValue: '', typeValidation: 'strict' },
        conditions: [
          {
            leftValue: expr('{{ $json.configError || "" }}'),
            operator: { type: 'string', operation: 'notEmpty' },
            rightValue: '',
          },
        ],
        combinator: 'and',
      },
    },
  },
});

const routeMedia = switchCase({
  version: 3.2,
  config: {
    name: 'Route by media type',
    parameters: {
      mode: 'rules',
      rules: {
        values: [
          {
            renameOutput: true,
            outputKey: 'image',
            conditions: {
              options: { caseSensitive: false, leftValue: '', typeValidation: 'strict' },
              conditions: [
                {
                  leftValue: expr('{{ $json.mimeType || "" }}'),
                  operator: { type: 'string', operation: 'startsWith' },
                  rightValue: 'image/',
                },
              ],
              combinator: 'and',
            },
          },
          {
            renameOutput: true,
            outputKey: 'pdf',
            conditions: {
              options: { caseSensitive: false, leftValue: '', typeValidation: 'strict' },
              conditions: [
                {
                  leftValue: expr('{{ $json.mimeType || "" }}'),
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
    onError: 'continueRegularOutput',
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
    onError: 'continueRegularOutput',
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
    onError: 'continueRegularOutput',
    parameters: {
      operation: 'crop',
      dataPropertyName: 'full',
      width: expr('{{ Math.max(1, Math.round(($("Image size").first().json?.size?.width || 1) * 2 * 0.62)) }}'),
      height: expr('{{ Math.max(1, Math.round(($("Image size").first().json?.size?.height || 1) * 2)) }}'),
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
      jsCode: `const meta = $('Prompt config').first().json;
let imgSize = {};
try { imgSize = $('Image size').first().json.size || {}; } catch (e) { imgSize = {}; }
const origW = Number(imgSize.width) || 0;
const origH = Number(imgSize.height) || 0;
let fullBuffer = null;
let leftBuffer = null;
let origBuffer = null;
try { fullBuffer = await this.helpers.getBinaryDataBuffer(0, 'full'); } catch (e) { fullBuffer = null; }
try { leftBuffer = await this.helpers.getBinaryDataBuffer(0, 'left'); } catch (e) { leftBuffer = null; }
try { origBuffer = await this.helpers.getBinaryDataBuffer(0, 'data'); } catch (e) { origBuffer = null; }

const useCrops = Boolean(fullBuffer && leftBuffer && (fullBuffer.length + leftBuffer.length) <= 8000000);
let contentImages = [];
let preSteps = [];
if (useCrops) {
  contentImages = [
    { type: 'image_url', image_url: { url: 'data:image/png;base64,' + fullBuffer.toString('base64') } },
    { type: 'image_url', image_url: { url: 'data:image/png;base64,' + leftBuffer.toString('base64') } },
  ];
  preSteps = [
    'Image size inspected: ' + (origW || '?') + 'x' + (origH || '?') + ' px (' + (meta.fileSize ? Math.max(1, Math.round(meta.fileSize / 1024)) + ' KB' : 'size n/a') + ')',
    'Upscale full page 200%: ' + (origW ? (origW * 2) + 'x' + (origH * 2) : '?') + ' px PNG (' + Math.max(1, Math.round(fullBuffer.length / 1024)) + ' KB)',
    'Crop left columns (62% width): ' + (origW ? Math.round(origW * 2 * 0.62) + 'x' + (origH * 2) : '?') + ' px PNG (' + Math.max(1, Math.round(leftBuffer.length / 1024)) + ' KB)',
    'Sent 2-image multipart vision payload (full + left crop, temperature=0, json_object, thinking=off)',
  ];
} else if (origBuffer) {
  const safeImgMime = /^image\\/(png|jpeg|jpg|webp|gif)$/i.test(String(meta.mimeType || '')) ? String(meta.mimeType).toLowerCase() : 'image/png';
  contentImages = [
    { type: 'image_url', image_url: { url: 'data:' + safeImgMime + ';base64,' + origBuffer.toString('base64') } },
  ];
  preSteps = [
    'Skipped 200% PNG crop fallback (' + (fullBuffer ? 'payload >8 MB guard' : 'editImage unavailable') + ') -> sent original ' + safeImgMime + ' (' + Math.max(1, Math.round(origBuffer.length / 1024)) + ' KB) directly to DeepSeek V4.1 Flash',
  ];
} else {
  return [{ json: { ...meta, parseError: 'Image binary buffer missing before vision call', rawText: '' } }];
}

const pipelineTrace = {
  route: 'image',
  mimeType: meta.mimeType || 'image/*',
  fileSizeBytes: meta.fileSize || null,
  model: 'deepseek-v4.1-flash-1017',
  provider: 'Academic Cloud Chat Completions',
  preprocessing: preSteps,
};
const prompt = String(meta.prompt || '') + (useCrops
  ? '\\n\\nThe two images show the same document: the first is the full page, the second is a zoomed left-column crop. Use the crop to resolve small text.'
  : '');
const body = {
  model: 'deepseek-v4.1-flash-1017',
  messages: [{
    role: 'user',
    content: [{ type: 'text', text: prompt }, ...contentImages],
  }],
  response_format: { type: 'json_object' },
  temperature: 0,
  max_tokens: 8192,
  chat_template_kwargs: { enable_thinking: false },
};
return [{ json: { ...meta, pipelineTrace, requestBody: body } }];`,
    },
  },
});

const analyzeDeepSeek = node({
  type: 'n8n-nodes-base.httpRequest',
  version: 4.5,
  config: {
    name: 'Analyze with DeepSeek',
    onError: 'continueRegularOutput',
    retryOnFail: true,
    maxTries: 2,
    parameters: {
      method: 'POST',
      url: 'https://chat-ai.academiccloud.de/v1/chat/completions',
      authentication: 'genericCredentialType',
      genericAuthType: 'httpBearerAuth',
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
        timeout: 120000,
        response: {
          response: { responseFormat: 'json' },
        },
      },
    },
    credentials: { httpBearerAuth: newCredential('Academic Cloud') },
  },
});

const analyzePdf = node({
  type: '@n8n/n8n-nodes-langchain.anthropic',
  version: 1,
  config: {
    name: 'Analyze PDF',
    onError: 'continueRegularOutput',
    retryOnFail: true,
    maxTries: 2,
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
      text: expr('{{ $("Prompt config").first().json.prompt }}'),
      simplify: true,
      options: { maxTokens: 8192 },
    },
  },
});

const unsupportedMedia = node({
  type: 'n8n-nodes-base.code',
  version: 2,
  config: {
    name: 'Unsupported media',
    parameters: {
      mode: 'runOnceForAllItems',
      language: 'javaScript',
      jsCode: `const meta = $('Prompt config').first().json;
const trace = {
  route: 'unsupported',
  mimeType: meta.mimeType || 'unknown',
  fileSizeBytes: meta.fileSize || null,
  model: null,
  provider: null,
  preprocessing: ['Unsupported MIME type rejected at Route by media type before invoking AI'],
};
return [{
  json: {
    meta,
    trace,
    extraction: null,
    parseError: 'Unsupported file media type: ' + (meta.mimeType || 'unknown'),
    rawText: '',
  },
}];`,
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
      jsCode: `const meta = $('Prompt config').first().json;
let trace = null;
try {
  trace = $('Build vision request').first().json.pipelineTrace || null;
} catch (e) {
  trace = null;
}
if (!trace) {
  trace = {
    route: 'pdf',
    mimeType: meta.mimeType || 'application/pdf',
    fileSizeBytes: meta.fileSize || null,
    model: 'claude-sonnet-5',
    provider: 'Anthropic document: analyze (Gateway credits)',
    preprocessing: [
      'PDF detected (' + (meta.fileSize ? Math.max(1, Math.round(meta.fileSize / 1024)) + ' KB' : 'size n/a') + ')',
      'Routed native PDF binary stream directly to Anthropic document:analyze (no raster resize/crop)',
      'Prompt & JSON schema loaded from matmissionen_document_types',
    ],
  };
}
if ($json.parseError) {
  return { json: { meta, trace: meta.pipelineTrace || null, extraction: null, parseError: $json.parseError, rawText: '' } };
}
if ($json.error) {
  const errMsg = typeof $json.error === 'string' ? $json.error : ($json.error.message || JSON.stringify($json.error));
  return { json: { meta, trace, extraction: null, parseError: 'Vision extraction failed: ' + errMsg, rawText: JSON.stringify($json).slice(0, 1000) } };
}
const contentArr = Array.isArray($json.content) ? $json.content : [];
const textBlock = contentArr.find(c => c && c.type === 'text' && c.text) || contentArr[0];
const raw =
  ($json.choices && $json.choices[0] && $json.choices[0].message && $json.choices[0].message.content) ||
  (textBlock && textBlock.text) ||
  $json.text ||
  '';
let text = String(raw).trim();
text = text.replace(/^\\x60{3}(?:json)?\\s*/i, '').replace(/\\x60{3}\\s*$/, '').trim();
let extraction = null;
let parseError = null;
if (!text) {
  parseError = 'The vision model returned an empty message. Raw response: ' + JSON.stringify($json).slice(0, 1000);
} else {
  try {
    extraction = JSON.parse(text);
  } catch (e1) {
    const start = text.indexOf('{');
    const end = text.lastIndexOf('}');
    if (start !== -1 && end > start) {
      try { extraction = JSON.parse(text.slice(start, end + 1)); } catch (e2) { parseError = String(e2.message || e2); }
    } else {
      parseError = String(e1.message || e1);
    }
  }
  if (!parseError && (extraction === null || typeof extraction !== 'object' || Array.isArray(extraction))) {
    parseError = 'Vision model returned valid JSON but not a JSON object (' + (Array.isArray(extraction) ? 'array' : typeof extraction) + ').';
    extraction = null;
  }
}
return { json: { meta, trace, extraction, parseError, rawText: text || JSON.stringify($json).slice(0, 1000) } };`,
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
const meta = input.meta || input;
const extraction = (input.extraction && typeof input.extraction === 'object' && !Array.isArray(input.extraction)) ? input.extraction : {};
const parseError = input.parseError || null;

const strOrNull = (v) => {
  if (typeof v === 'string') {
    const t = v.trim();
    return t || null;
  }
  if (typeof v === 'number' && isFinite(v)) return String(v);
  return null;
};
const num = (v) => {
  if (typeof v === 'number' && isFinite(v)) return v;
  if (typeof v === 'string' && v.trim() !== '') {
    let s = v.replace(/\\b(SEK|KR)\\b/gi, '').replace(/[\\s\\u00A0]/g, '');
    if (/,\\d{1,2}$/.test(s)) {
      s = s.replace(/\\./g, '').replace(',', '.');
    } else {
      s = s.replace(/,/g, '');
    }
    if (!/[0-9]/.test(s)) return null;
    const n = Number(s);
    if (isFinite(n)) return n;
  }
  return null;
};
const numOrNull = (v) => { const n = num(v); return n === null ? null : n; };
const isValidIso = (iso) => {
  if (!/^\\d{4}-\\d{2}-\\d{2}$/.test(iso)) return false;
  const d = new Date(iso + 'T12:00:00Z');
  return !isNaN(d.getTime()) && d.toISOString().slice(0, 10) === iso;
};
const normDate = (v) => {
  if (!v) return null;
  const s = String(v).trim();
  let iso = null;
  if (/^\\d{4}-\\d{2}-\\d{2}$/.test(s)) iso = s;
  else if (/^\\d{6}$/.test(s)) iso = '20' + s.slice(0, 2) + '-' + s.slice(2, 4) + '-' + s.slice(4, 6);
  else {
    const dmy = s.match(/^(\\d{1,2})[./-](\\d{1,2})[./-](\\d{4})$/);
    if (dmy) iso = dmy[3] + '-' + dmy[2].padStart(2, '0') + '-' + dmy[1].padStart(2, '0');
  }
  return (iso && isValidIso(iso)) ? iso : null;
};
const normCity = (v) => {
  const str = strOrNull(v);
  if (!str) return null;
  let s = str.split('/')[0].trim();
  s = s.replace(/^(Matmissionen|Matmission|Matcentralen|Stockholms Stadsmission)\\s+/i, '').trim();
  s = s.replace(/\\s+(Stadsmissionen|Stadsmission|Matmissionen|Matmission|Matcentralen).*$/i, '').trim();
  if (/^trollhättans$/i.test(s)) s = 'Trollhättan';
  if (s && s === s.toUpperCase()) {
    s = s.split(/([\\s-]+)/).map(p => (/^[A-ZÅÄÖ]+$/.test(p) ? p.charAt(0).toUpperCase() + p.slice(1).toLowerCase() : p)).join('');
  }
  return s || null;
};
const fromRef = (ref) => {
  if (!ref) return null;
  const m = String(ref).match(/Mm\\s+([^\\s,]+)/i);
  if (!m) return null;
  const c = normCity(m[1]);
  return (c && !/^\\d+$/.test(c)) ? c : null;
};
const cityNoise = new Set(['MATCENTRALEN', 'MATMISSIONEN', 'MATMISSION', 'LOM', 'AB', 'STADSMISSION', 'STADSMISSIONEN', 'STOCKHOLMS', 'SVERIGE', 'SUPPLIER', 'HAULER', 'TRANSPORT', 'LOGISTIK', 'KUND', 'AVSANDARE', 'AVSÄNDARE', 'MOTTAGARE', 'FRAN', 'FRÅN', 'TILL', 'OCH', 'FRAKT', 'PALL']);
const cityFromEvidence = (ev) => {
  if (!ev || !ev.fromTo) return null;
  const raw = String(ev.fromTo).trim();
  if (/^frakt\\b/i.test(raw)) return null;
  const parts = raw.split('/');
  if (parts.length < 2 || !parts[0].trim() || !parts[1].trim()) return null;
  const tokens = parts[0].toUpperCase().replace(/[^A-ZÅÄÖ0-9 -]/g, ' ').split(/\\s+/).filter(Boolean);
  const candidates = tokens.filter(t => !cityNoise.has(t) && t.length >= 4 && !/^\\d+$/.test(t));
  return candidates.length ? candidates[candidates.length - 1] : null;
};
const titleCity = (c) => c ? c.charAt(0).toUpperCase() + c.slice(1).toLowerCase() : null;
const daysBetween = (a, b) => Math.abs((new Date(a).getTime() - new Date(b).getTime()) / 86400000);
const flag = (arr, code, severity, field, message, evidence) => {
  arr.push({ code, severity, field: field || null, message, evidence: evidence || null });
};

const REVIEW_CODES = new Set([
  'VAT_MISMATCH',
  'UNIT_MISMATCH',
  'WEIGHT_MISSING',
  'DATE_CLUSTER_OUTLIER',
  'LOW_CONFIDENCE',
  'EXTRACTION_PARSE_FAILED',
  'INVOICE_NUMBER_MISSING',
  'SHIPMENT_TOTAL_MISSING',
  'LINE_SUM_MISMATCH',
  'ZERO_OR_NEGATIVE',
  'UNKNOWN_DOCUMENT_TYPE',
  'CURRENCY_MISMATCH',
]);
const needsReview = (flags) => flags.some(f => f.severity === 'error' || REVIEW_CODES.has(f.code));

let rules = {};
try {
  rules = typeof meta.validationRules === 'string'
    ? JSON.parse(meta.validationRules || '{}')
    : (meta.validationRules || {});
} catch (e) {
  rules = {};
}
const defaultVatRate = numOrNull(rules.defaultVatRate) ?? 0.25;
const maxPricePerKg = numOrNull(rules.maxPricePerKg) ?? 10;
const minPricePerKg = numOrNull(rules.minPricePerKg) ?? 0.1;
const maxPricePerPallet = numOrNull(rules.maxPricePerPallet) ?? 5000;
const minPricePerPallet = numOrNull(rules.minPricePerPallet) ?? 50;
const maxWeightPerPallet = numOrNull(rules.maxWeightPerPallet) ?? 2000;
const minWeightPerPallet = numOrNull(rules.minWeightPerPallet) ?? 50;
const dateOutlierDays = numOrNull(rules.dateOutlierDays) ?? 90;
const confidenceThreshold = numOrNull(rules.confidenceThreshold) ?? 0.7;

const sourceHash = meta.sourceHash || 'unknown';
const documentId = sourceHash.slice(0, 16);
const documentType = meta.documentType || extraction.documentType || 'transport_invoice';
const isPdfMeta = /pdf/i.test(String(meta.mimeType || '')) || /\\.pdf$/i.test(String(meta.sourceFile || ''));
const baseTrace = input.trace || meta.pipelineTrace || {
  route: meta.configError ? 'config_error' : (isPdfMeta ? 'pdf' : 'image'),
  mimeType: meta.mimeType || null,
  fileSizeBytes: meta.fileSize || null,
  model: meta.configError ? null : (isPdfMeta ? 'claude-sonnet-5' : 'deepseek-v4.1-flash-1017'),
  provider: meta.configError ? null : (isPdfMeta ? 'Anthropic document: analyze' : 'Academic Cloud DeepSeek Vision'),
  preprocessing: [],
};
const pipelineAudit = {
  route: baseTrace.route,
  mimeType: baseTrace.mimeType,
  fileSizeBytes: baseTrace.fileSizeBytes,
  model: baseTrace.model,
  provider: baseTrace.provider,
  preprocessing: Array.isArray(baseTrace.preprocessing) ? baseTrace.preprocessing : [],
  configLoaded: !meta.configError,
  documentType,
  processedAt: new Date().toISOString(),
  previewDataUrl: (typeof meta.previewDataUrl === 'string' && meta.previewDataUrl.startsWith('data:')) ? meta.previewDataUrl : null,
  checksExecuted: [
    'json_schema_parse',
    'printed_evidence_grounding',
    'swedish_date_normalization',
    'pallet_sum_excluding_engangspall',
    'chargeable_weight_vs_gross',
    'vat_basis_and_math_reconciliation',
    'date_cluster_outlier_check',
    'zero_guessing_null_preservation',
  ],
};

if (meta.configError === 'UNKNOWN_DOCUMENT_TYPE' || meta.configError === 'MISSING_FILE') {
  const flags = [];
  const errCode = meta.configError === 'MISSING_FILE' ? 'EXTRACTION_PARSE_FAILED' : 'UNKNOWN_DOCUMENT_TYPE';
  const errMsg = meta.configError === 'MISSING_FILE'
    ? 'No file uploaded: ensure the multipart form uses field name "field-0" (or attaches a PNG/JPG/PDF binary).'
    : ('Unknown or unconfigured document type "' + (meta.documentType || 'unknown') + '" for ' + (meta.sourceFile || 'the document') + '.');
  flag(flags, errCode, 'error', 'documentType', errMsg, meta.documentType || null);
  return [{ json: {
    documentRow: {
      documentId,
      documentType: meta.documentType || 'unknown',
      sourceFile: meta.sourceFile || null,
      sourceHash,
      invoiceKey: 'unknown|' + sourceHash,
      batchId: meta.batchId || null,
      issuer: null,
      invoiceNumber: null,
      invoiceDate: null,
      currency: null,
      printedTotalExVat: null,
      printedTotalIncVat: null,
      shipmentCount: 0,
      totalPallets: 0,
      totalHaulingWeightKg: 0,
      confidence: 0,
      status: 'failed',
      flags_object: JSON.stringify(flags),
      rawExtraction_object: JSON.stringify({ configError: meta.configError, documentType: meta.documentType || null, _pipeline: pipelineAudit }),
    },
    shipmentRows: [],
  } }];
}

if (parseError) {
  const flags = [];
  flag(flags, 'EXTRACTION_PARSE_FAILED', 'error', 'document',
    'Could not process extraction for ' + (meta.sourceFile || 'the document') + ': ' + parseError,
    String(input.rawText || parseError || '').slice(0, 500));
  return [{ json: {
    documentRow: {
      documentId,
      documentType,
      sourceFile: meta.sourceFile || null,
      sourceHash,
      invoiceKey: 'unknown|' + sourceHash,
      batchId: meta.batchId || null,
      issuer: null,
      invoiceNumber: null,
      invoiceDate: null,
      currency: null,
      printedTotalExVat: null,
      printedTotalIncVat: null,
      shipmentCount: 0,
      totalPallets: 0,
      totalHaulingWeightKg: 0,
      confidence: 0,
      status: 'failed',
      flags_object: JSON.stringify(flags),
      rawExtraction_object: JSON.stringify({ parseError, rawText: input.rawText || '', _pipeline: pipelineAudit }),
    },
    shipmentRows: [],
  } }];
}

const documentConfidence = numOrNull(extraction.documentConfidence);
const lowConfidence = documentConfidence !== null && documentConfidence < confidenceThreshold;

if (documentType === 'energy_bill') {
  const issuer = strOrNull(extraction.issuer || extraction.supplier);
  const invoiceNumber = strOrNull(extraction.invoiceNumber);
  const invoiceDate = normDate(extraction.invoiceDate);
  const currency = extraction.currency ? String(extraction.currency).trim().toUpperCase() : null;
  const printedTotalExVat = numOrNull(extraction.printedTotalExVat ?? extraction.amountExVat);
  const printedTotalIncVat = numOrNull(extraction.printedTotalIncVat ?? extraction.amountIncVat);
  const kwh = numOrNull(extraction.kwh ?? extraction.kWh);
  const invoiceKey = (issuer || 'unknown') + '|' + (invoiceNumber || sourceHash);
  const docFlags = [];

  if (!invoiceNumber) flag(docFlags, 'INVOICE_NUMBER_MISSING', 'error', 'invoiceNumber',
    'The invoice number is missing from ' + (meta.sourceFile || 'the energy bill') + '.', null);
  if (!invoiceDate) flag(docFlags, 'INVOICE_DATE_MISSING', 'warning', 'invoiceDate',
    'Energy bill ' + (invoiceNumber || meta.sourceFile || '') + ' has no invoice date printed.', null);
  if (!issuer) flag(docFlags, 'ISSUER_NOT_FOUND', 'warning', 'issuer',
    'Energy bill ' + (invoiceNumber || meta.sourceFile || '') + ': the supplier/issuer is not printed.', null);
  if (printedTotalExVat === null && printedTotalIncVat === null) flag(docFlags, 'INVOICE_TOTAL_MISSING', 'warning', 'printedTotalExVat',
    'Energy bill ' + (invoiceNumber || meta.sourceFile || '') + ' has no invoice total printed.', null);
  if (currency && currency !== 'SEK') flag(docFlags, 'CURRENCY_MISMATCH', 'error', 'currency',
    'Energy bill ' + (invoiceNumber || meta.sourceFile || '') + ' uses currency ' + currency + ', expected SEK.', currency);
  if (kwh === null) flag(docFlags, 'KWH_MISSING', 'error', 'kwh',
    'Energy bill ' + (invoiceNumber || meta.sourceFile || '') + ' has no kWh consumption printed.', null);
  if (kwh !== null && kwh <= 0) flag(docFlags, 'ZERO_OR_NEGATIVE', 'error', 'kwh',
    'Energy bill ' + (invoiceNumber || meta.sourceFile || '') + ' has non-positive kWh (' + kwh + ').', null);
  if (printedTotalExVat !== null && printedTotalExVat <= 0) flag(docFlags, 'ZERO_OR_NEGATIVE', 'error', 'printedTotalExVat',
    'Energy bill ' + (invoiceNumber || meta.sourceFile || '') + ' has non-positive ex-VAT amount (' + printedTotalExVat + ').', null);
  if (printedTotalIncVat !== null && printedTotalIncVat <= 0) flag(docFlags, 'ZERO_OR_NEGATIVE', 'error', 'printedTotalIncVat',
    'Energy bill ' + (invoiceNumber || meta.sourceFile || '') + ' has non-positive inc-VAT amount (' + printedTotalIncVat + ').', null);
  if (lowConfidence) flag(docFlags, 'LOW_CONFIDENCE', 'warning', 'confidence',
    'Energy bill ' + (invoiceNumber || meta.sourceFile || '') + ' extraction confidence (' + documentConfidence + ') is below threshold ' + confidenceThreshold + '.', null);

  return [{ json: {
    documentRow: {
      documentId,
      documentType,
      sourceFile: meta.sourceFile || null,
      sourceHash,
      invoiceKey,
      batchId: meta.batchId || null,
      issuer,
      invoiceNumber,
      invoiceDate,
      currency,
      printedTotalExVat,
      printedTotalIncVat,
      shipmentCount: 0,
      totalPallets: 0,
      totalHaulingWeightKg: 0,
      confidence: documentConfidence,
      status: (needsReview(docFlags) || lowConfidence) ? 'needs_review' : 'accepted',
      flags_object: JSON.stringify(docFlags),
      rawExtraction_object: JSON.stringify({ ...extraction, _pipeline: pipelineAudit }),
    },
    shipmentRows: [],
  } }];
}

const invoiceNumber = strOrNull(extraction.invoiceNumber);
const issuer = strOrNull(extraction.issuer);
const invoiceDate = normDate(extraction.invoiceDate);
const currency = extraction.currency ? String(extraction.currency).trim().toUpperCase() : null;
const printedTotalExVat = numOrNull(extraction.printedTotalExVat);
const printedTotalIncVat = numOrNull(extraction.printedTotalIncVat);
const docVatRate = numOrNull(extraction.vatRate);
const invoiceKey = (issuer || 'unknown') + '|' + (invoiceNumber || sourceHash);

const docFlags = [];
if (!invoiceNumber) flag(docFlags, 'INVOICE_NUMBER_MISSING', 'error', 'invoiceNumber',
  'The invoice number is missing from ' + (meta.sourceFile || 'the document') + '.', null);
if (!invoiceDate) flag(docFlags, 'INVOICE_DATE_MISSING', 'warning', 'invoiceDate',
  'Invoice ' + (invoiceNumber || meta.sourceFile || '') + ' has no invoice date printed.', null);
if (!issuer) flag(docFlags, 'ISSUER_NOT_FOUND', 'warning', 'issuer',
  'Invoice ' + (invoiceNumber || meta.sourceFile || '') + ': the issuer/carrier is not printed, so Booked at cannot be filled.', null);
if (printedTotalExVat === null && printedTotalIncVat === null) flag(docFlags, 'INVOICE_TOTAL_MISSING', 'warning', 'printedTotalExVat',
  'Invoice ' + (invoiceNumber || meta.sourceFile || '') + ' has no invoice-level total printed.', null);
if (currency && currency !== 'SEK') flag(docFlags, 'CURRENCY_MISMATCH', 'error', 'currency',
  'Invoice ' + (invoiceNumber || meta.sourceFile || '') + ' uses currency ' + currency + ', expected SEK.', currency);
if (lowConfidence) flag(docFlags, 'LOW_CONFIDENCE', 'warning', 'confidence',
  'Invoice ' + (invoiceNumber || meta.sourceFile || '') + ' extraction confidence (' + documentConfidence + ') is below threshold ' + confidenceThreshold + '.', null);

const rawShipments = (Array.isArray(extraction.shipments) ? extraction.shipments : []).filter(s => s && typeof s === 'object' && !Array.isArray(s));
const shipmentRows = rawShipments.map((s, idx) => {
  const sFlags = [];
  const shipmentId = strOrNull(s.shipmentId);
  const shipmentDate = normDate(s.shipmentDate);
  const rawCompany = strOrNull(s.company);
  const company = (rawCompany && /matmission|stadsmission|matcentralen/i.test(rawCompany)) ? null : rawCompany;
  let fromCity = normCity(s.fromCity) || fromRef(s.reference);
  const toCity = normCity(s.toCity);
  if (
    s.fromCitySource === 'explicit' &&
    fromCity &&
    toCity &&
    fromCity.toLowerCase() === toCity.toLowerCase() &&
    s.evidence &&
    s.evidence.fromTo &&
    /^frakt\\b/i.test(String(s.evidence.fromTo).trim()) &&
    !fromRef(s.reference)
  ) {
    fromCity = null;
  }
  const evidenceCity = cityFromEvidence(s.evidence);
  if (
    evidenceCity &&
    fromCity &&
    String(normCity(fromCity)).toUpperCase() !== evidenceCity &&
    evidenceCity !== String(toCity || '').toUpperCase() &&
    (!rawCompany || evidenceCity !== rawCompany.toUpperCase())
  ) {
    const candidate = titleCity(evidenceCity);
    flag(sFlags, 'FROM_CITY_CORRECTED_FROM_EVIDENCE', 'warning', 'fromCity',
      'Shipment ' + (idx + 1) + ': extracted origin "' + fromCity + '" contradicts the printed evidence "' + s.evidence.fromTo + '"; using "' + candidate + '".', s.evidence.fromTo);
    fromCity = candidate;
  }
  const bookedAt = strOrNull(s.bookedAt) || issuer || null;
  const haulageContractor = strOrNull(s.haulageContractor);
  const pallets = numOrNull(s.pallets);
  const unit = s.unit ? String(s.unit).trim() : null;
  const grossWeightKg = numOrNull(s.grossWeightKg);
  const haulingWeightKg = numOrNull(s.haulingWeightKg);
  const printedTotal = numOrNull(s.printedTotal);
  const pricePrinted = numOrNull(s.pricePrinted);
  const priceBasis = s.priceBasis || 'unknown';

  const printedVatRateRaw = numOrNull(s.vatRate) ?? docVatRate;
  let vatRate = printedVatRateRaw;
  let vatAssumed = false;
  if (vatRate !== null && vatRate > 1) vatRate = vatRate / 100;
  if (vatRate === null) {
    vatRate = defaultVatRate;
    vatAssumed = true;
  }

  let priceExVat = numOrNull(s.priceExVat);
  if (priceExVat === null && priceBasis === 'inc_vat') {
    const incSource = numOrNull(s.priceIncVat) ?? printedTotal;
    if (incSource !== null) priceExVat = Math.round((incSource / (1 + vatRate)) * 100) / 100;
  }
  if (priceExVat === null && printedTotal !== null) {
    priceExVat = printedTotal;
  }

  const priceIncVat = priceExVat !== null ? Math.round(priceExVat * (1 + vatRate) * 100) / 100 : null;
  const pricePerPalletExVat = (priceExVat !== null && pallets && pallets > 0) ? Math.round((priceExVat / pallets) * 100) / 100 : null;
  const pricePerKgExVat = (priceExVat !== null && haulingWeightKg && haulingWeightKg > 0) ? Math.round((priceExVat / haulingWeightKg) * 10000) / 10000 : null;
  const shipmentKey = invoiceKey + '|' + (shipmentId || [shipmentDate, fromCity, toCity, pallets, haulingWeightKg, printedTotal].join('|'));

  if (!shipmentDate) flag(sFlags, 'DATE_MISSING', 'warning', 'shipmentDate', 'Shipment ' + (idx + 1) + ' has no shipment date.', null);
  if (invoiceDate && shipmentDate && ((new Date(invoiceDate).getTime() - new Date(shipmentDate).getTime()) / 86400000 > 30)) {
    flag(sFlags, 'DATE_OUT_OF_RANGE', 'warning', 'shipmentDate',
      'Shipment ' + (idx + 1) + ' is dated ' + shipmentDate + ', more than 30 days before invoice date ' + invoiceDate + '.', null);
  }
  if (!fromCity) flag(sFlags, 'CITY_MISSING', 'warning', 'fromCity', 'Shipment ' + (idx + 1) + ' (' + (toCity || 'unknown destination') + ') has no origin city; it is not guessed.', null);
  if (!toCity) flag(sFlags, 'CITY_MISSING', 'warning', 'toCity', 'Shipment ' + (idx + 1) + ' has no destination city.', null);
  if (pallets === null) flag(sFlags, 'PALLETS_MISSING', 'error', 'pallets', 'Shipment ' + (idx + 1) + ' has no pallet count.', null);
  if (pallets !== null && pallets <= 0) flag(sFlags, 'ZERO_OR_NEGATIVE', 'error', 'pallets', 'Shipment ' + (idx + 1) + ' has a non-positive pallet count.', null);
  if (haulingWeightKg !== null && haulingWeightKg <= 0) flag(sFlags, 'ZERO_OR_NEGATIVE', 'error', 'haulingWeightKg', 'Shipment ' + (idx + 1) + ' has a non-positive hauling weight.', null);
  if (grossWeightKg !== null && grossWeightKg <= 0) flag(sFlags, 'ZERO_OR_NEGATIVE', 'error', 'grossWeightKg', 'Shipment ' + (idx + 1) + ' has a non-positive gross weight.', null);
  if (priceExVat !== null && priceExVat <= 0) flag(sFlags, 'ZERO_OR_NEGATIVE', 'error', 'priceExVat', 'Shipment ' + (idx + 1) + ' has a non-positive price.', null);

  if (haulingWeightKg === null && grossWeightKg === null) {
    flag(sFlags, 'WEIGHT_MISSING', 'warning', 'haulingWeightKg', 'Shipment ' + (idx + 1) + ' has no weight, so cost per kg cannot be calculated.', null);
    if (pallets !== null && pallets > 0 && (String(unit || '').trim().toLowerCase() === 'kg' || (!unit && /\\b1\\s*kg\\b/i.test(String((s.evidence && s.evidence.pallets) || ''))))) {
      flag(sFlags, 'UNIT_MISMATCH', 'warning', 'unit',
        'Shipment ' + (idx + 1) + ': pallet line is billed in unit Kg with no weight printed; price is for pallets, not kg.', unit || (s.evidence && s.evidence.pallets) || null);
    }
  }

  if (printedTotal === null) {
    flag(sFlags, 'SHIPMENT_TOTAL_MISSING', 'error', 'printedTotal', 'Shipment ' + (idx + 1) + ': the shipment total is not printed and could not be derived from printed line amounts.', null);
  } else if (priceExVat === null) {
    flag(sFlags, 'PRICE_MISSING', 'error', 'priceExVat', 'Shipment ' + (idx + 1) + ' has no usable price.', null);
  }

  if (vatAssumed) {
    flag(sFlags, 'VAT_RATE_ASSUMED', 'warning', 'vatRate',
      'Shipment ' + (idx + 1) + ': no VAT rate is printed; applied default transport VAT rate of ' + Math.round(vatRate * 100) + '%.', null);
  }
  if (
    (priceBasis === 'ambiguous' && (vatRate === null || vatRate > 0)) ||
    (printedVatRateRaw !== null && vatRate > 0 && printedTotal !== null && priceIncVat !== null && Math.abs(printedTotal - priceIncVat) > 0.05 && (priceBasis !== 'ex_vat' || (s.vatAmount == null && pricePrinted !== null && Math.abs(printedTotal - pricePrinted) <= 0.05)))
  ) {
    flag(sFlags, 'VAT_MISMATCH', 'warning', 'priceExVat',
      'Shipment ' + (idx + 1) + ': VAT rate is printed (' + Math.round(vatRate * 100) + '%) but printed total (' + printedTotal + ') differs from computed inclusive VAT (' + priceIncVat + ').', null);
  }

  if (!bookedAt) flag(sFlags, 'BOOKED_AT_MISSING', 'warning', 'bookedAt', 'Shipment ' + (idx + 1) + ': no carrier/issuer is printed for Booked at.', null);
  if (!haulageContractor) flag(sFlags, 'HAULIER_MISSING', 'warning', 'haulageContractor', 'Shipment ' + (idx + 1) + ': no haulage contractor is printed.', null);

  if (pricePerKgExVat !== null && (pricePerKgExVat > maxPricePerKg || pricePerKgExVat < minPricePerKg)) {
    flag(sFlags, 'ODD_VALUE', 'warning', 'pricePerKgExVat', 'Shipment ' + (idx + 1) + ': price per kg is ' + pricePerKgExVat + ' SEK, outside the expected range (' + minPricePerKg + '-' + maxPricePerKg + ').', null);
  }
  if (pricePerPalletExVat !== null && (pricePerPalletExVat > maxPricePerPallet || pricePerPalletExVat < minPricePerPallet)) {
    flag(sFlags, 'ODD_VALUE', 'warning', 'pricePerPalletExVat', 'Shipment ' + (idx + 1) + ': price per pallet is ' + pricePerPalletExVat + ' SEK, outside the expected range (' + minPricePerPallet + '-' + maxPricePerPallet + ').', null);
  }
  if (haulingWeightKg !== null && pallets && pallets > 0) {
    const weightPerPallet = Math.round((haulingWeightKg / pallets) * 100) / 100;
    if (weightPerPallet > maxWeightPerPallet || weightPerPallet < minWeightPerPallet) {
      flag(sFlags, 'ODD_VALUE', 'warning', 'haulingWeightKg', 'Shipment ' + (idx + 1) + ': weight per pallet is ' + weightPerPallet + ' kg, outside the expected range (' + minWeightPerPallet + '-' + maxWeightPerPallet + ').', null);
    }
  }
  if ((rawCompany && /matcentralen/i.test(rawCompany)) || (s.evidence && s.evidence.fromTo && /matcentralen/i.test(s.evidence.fromTo))) {
    flag(sFlags, 'CUSTOMER_MISMATCH', 'warning', 'company', 'Shipment ' + (idx + 1) + ' references Matcentralen, not Matmissionen. Confirm it belongs to this invoice.', null);
  }

  return {
    documentId, shipmentKey, shipmentId, shipmentDate, company, fromCity, toCity, bookedAt, haulageContractor,
    pallets, grossWeightKg, haulingWeightKg, priceExVat, priceIncVat, vatRate, pricePerPalletExVat, pricePerKgExVat,
    reference: strOrNull(s.reference), service: strOrNull(s.service), temperature: strOrNull(s.temperature),
    volumeM3: numOrNull(s.volumeM3), co2Kg: numOrNull(s.co2Kg), confidence: numOrNull(s.confidence) || 0,
    status: needsReview(sFlags) ? 'needs_review' : 'accepted',
    flags: sFlags,
  };
});

const dates = shipmentRows.map(s => s.shipmentDate).filter(Boolean).sort();
const medianDate = dates.length ? dates[Math.floor(dates.length / 2)] : null;
if (medianDate) {
  for (const s of shipmentRows) {
    if (s.shipmentDate && daysBetween(s.shipmentDate, medianDate) > dateOutlierDays) {
      flag(s.flags, 'DATE_CLUSTER_OUTLIER', 'warning', 'shipmentDate',
        'Shipment ' + (s.shipmentId || 'row') + ' is dated ' + s.shipmentDate + ', more than ' + dateOutlierDays + ' days from the other shipments on this invoice.', null);
      if (s.status === 'accepted') s.status = 'needs_review';
    }
  }
}

if (shipmentRows.length > 0 && printedTotalExVat !== null && shipmentRows.every(s => s.priceExVat !== null)) {
  const sumExVat = Math.round(shipmentRows.reduce((sum, s) => sum + s.priceExVat, 0) * 100) / 100;
  if (Math.abs(sumExVat - printedTotalExVat) > 0.05) {
    flag(docFlags, 'LINE_SUM_MISMATCH', 'error', 'printedTotalExVat',
      'Sum of shipment ex-VAT prices (' + sumExVat + ') differs from printed invoice total (' + printedTotalExVat + ').', null);
  }
}

const allFlags = docFlags.concat(...shipmentRows.map(s => s.flags.map(f => ({ ...f, shipmentId: s.shipmentId }))));
const status = (needsReview(allFlags) || lowConfidence) ? 'needs_review' : 'accepted';
const totalPallets = shipmentRows.reduce((sum, s) => sum + (s.pallets || 0), 0);
const totalHaulingWeightKg = shipmentRows.reduce((sum, s) => sum + (s.haulingWeightKg || 0), 0);

const documentRow = {
  documentId, documentType, sourceFile: meta.sourceFile || null, sourceHash, invoiceKey,
  batchId: meta.batchId || null, issuer, invoiceNumber, invoiceDate,
  currency,
  printedTotalExVat,
  printedTotalIncVat,
  shipmentCount: shipmentRows.length, totalPallets, totalHaulingWeightKg,
  confidence: documentConfidence, status,
  flags_object: JSON.stringify(allFlags),
  rawExtraction_object: JSON.stringify({ ...extraction, _pipeline: pipelineAudit }),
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
      returnAll: true,
    },
  },
});

const checkExisting = node({
  type: 'n8n-nodes-base.code',
  version: 2,
  config: {
    name: 'Check existing',
    parameters: {
      mode: 'runOnceForAllItems',
      language: 'javaScript',
      jsCode: `const doc = $('Validate and build rows').first().json.documentRow;
const matches = $input.all().map(i => i.json).filter(r => r && r.id && r.status !== 'failed');
const nonDup = matches.filter(r => r.status !== 'duplicate');
const dup = (doc.status !== 'failed' && matches.length > 0) ? (nonDup[0] || matches[0]) : null;
return [{ json: { isDuplicate: Boolean(dup), matchedId: dup ? dup.id : null, matchedDocumentId: dup ? dup.documentId : null } }];`,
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
            leftValue: expr('{{ $json.isDuplicate ? "yes" : "" }}'),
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
const check = $input.first().json || {};
const flags = JSON.parse(doc.flags_object || '[]');
flags.push({ code: 'DUPLICATE_DOCUMENT', severity: 'error', field: 'document',
  message: 'Duplicate invoice: this file or invoice number has already been processed. It was not added to the statistics again.',
  evidence: doc.invoiceNumber || doc.sourceFile || null });
let rawObj = {};
try { rawObj = JSON.parse(doc.rawExtraction_object || '{}'); } catch (e) { rawObj = {}; }
rawObj._pipeline = Object.assign({}, rawObj._pipeline || {}, {
  duplicateMatch: { matchedId: check.matchedId || null, matchedDocumentId: check.matchedDocumentId || null, outcome: 'blocked_duplicate' },
});
delete rawObj._pipeline.previewDataUrl;
return [{ json: {
  ...doc,
  documentId: doc.documentId + '-dup-' + Date.now(),
  status: 'duplicate',
  flags_object: JSON.stringify(flags),
  rawExtraction_object: JSON.stringify(rawObj),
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
      columns: {
        mappingMode: 'defineBelow',
        value: DOCUMENTS_VALUE,
        schema: DOCUMENTS_SCHEMA,
      },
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
      columns: {
        mappingMode: 'defineBelow',
        value: DOCUMENTS_VALUE,
        schema: DOCUMENTS_SCHEMA,
      },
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
      columns: {
        mappingMode: 'defineBelow',
        value: SHIPMENTS_VALUE,
        schema: SHIPMENTS_SCHEMA,
      },
    },
  },
});

export default workflow('matmissionen-document-intake', 'Matmissionen document intake')
  .add(form)
  .to(prepare)
  .to(getDocType)
  .to(promptConfig)
  .to(
    hasConfigError
      .onTrue(validate)
      .onFalse(
        routeMedia
          .onCase(0, imageInfo.to(upscaleFull.to(cropLeft.to(buildVisionRequest.to(analyzeDeepSeek.to(parseExtraction))))))
          .onCase(1, analyzePdf.to(parseExtraction))
          .onCase(2, unsupportedMedia.to(validate)),
      ),
  )
  .add(parseExtraction.to(validate))
  .add(
    validate
      .to(getExisting)
      .to(checkExisting)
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
      ),
  );
