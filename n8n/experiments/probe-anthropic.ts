import { workflow, node, trigger } from '@n8n/workflow-sdk';

const form = trigger({
  type: 'n8n-nodes-base.formTrigger',
  version: 2.8,
  config: {
    name: 'Upload invoice',
    parameters: {
      formTitle: 'Matmissionen invoice intake (probe)',
      formDescription: 'Upload one transport invoice (PNG, JPG, or PDF).',
      formFields: {
        values: [
          {
            fieldLabel: 'Invoice file',
            fieldName: 'data',
            fieldType: 'file',
            multipleFiles: false,
            requiredField: true,
          },
        ],
      },
      responseMode: 'onReceived',
      options: { path: 'matmissionen-probe' },
    },
  },
});

const read = node({
  type: '@n8n/n8n-nodes-langchain.anthropic',
  version: 1,
  config: {
    name: 'Read invoice',
    parameters: {
      resource: 'document',
      operation: 'analyze',
      inputType: 'binary',
      binaryPropertyName: 'data',
      text: 'Read this invoice and return only JSON: {"invoiceNumber": string, "shipments": [{"toCity": string, "pallets": number}]}. Do not use markdown.',
      simplify: true,
      options: { maxTokens: 8192 },
    },
  },
});

export default workflow('matmissionen-probe', 'Matmissionen probe').add(form).to(read);
