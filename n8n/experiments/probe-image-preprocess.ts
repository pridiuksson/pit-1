import { workflow, node, trigger, expr } from '@n8n/workflow-sdk';

// Throwaway probe: verifies that Edit Image (information -> resize -> crop)
// works on n8n Cloud and produces both `full` and `left` binaries.
// Form: https://matmissionen.app.n8n.cloud/form/matmissionen-image-probe

const form = trigger({
  type: 'n8n-nodes-base.formTrigger',
  version: 2.8,
  config: {
    name: 'Upload image',
    parameters: {
      formTitle: 'Image preprocessing probe',
      formFields: {
        values: [
          {
            fieldLabel: 'Image',
            fieldName: 'data',
            fieldType: 'file',
            multipleFiles: false,
            acceptFileTypes: 'png,jpg,jpeg',
            requiredField: true,
          },
        ],
      },
      responseMode: 'onReceived',
      options: { path: 'matmissionen-image-probe' },
    },
  },
});

const info = node({
  type: 'n8n-nodes-base.editImage',
  version: 2,
  config: {
    name: 'Image size',
    parameters: { operation: 'information', dataPropertyName: 'data' },
  },
});

const upscale = node({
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

const crop = node({
  type: 'n8n-nodes-base.editImage',
  version: 2,
  config: {
    name: 'Crop left',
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

const leftInfo = node({
  type: 'n8n-nodes-base.editImage',
  version: 2,
  config: {
    name: 'Left size',
    parameters: { operation: 'information', dataPropertyName: 'left' },
  },
});

const report = node({
  type: 'n8n-nodes-base.code',
  version: 2,
  config: {
    name: 'Report',
    parameters: {
      mode: 'runOnceForEachItem',
      language: 'javaScript',
      jsCode: `const original = $('Image size').first().json.size;
const left = $json.size;
const full = $binary.full;
const leftBin = $binary.left;
return { json: {
  original,
  full: { fileSize: full.fileSize, mimeType: full.mimeType, dataLength: full.data.length },
  left: { size: left, fileSize: leftBin.fileSize, mimeType: leftBin.mimeType, dataLength: leftBin.data.length },
} };`,
    },
  },
});

export default workflow('matmissionen-image-probe', 'Matmissionen image probe')
  .add(form)
  .to(info)
  .to(upscale)
  .to(crop)
  .to(leftInfo)
  .to(report);
