/**
 * Template definitions for CraftMyPDF invoice generation.
 *
 * Each template has:
 *   - `id`: CraftMyPDF template ID
 *   - `label`: human-readable slug (used in filenames)
 *   - `description`: what the template looks like / good for
 *   - `fields`: the actual mustache variable names the template expects
 *   - `sampleData`: realistic example data that produces a well-formed PDF
 *
 * IMPORTANT: These field names come from the CraftMyPDF visual editor,
 * NOT from the pipeline's extraction schema. The mapping between
 * PDF fields → extraction fields (customerName, referenceNumber, etc.)
 * is handled by the LLM during the routing step.
 *
 * Source of truth: Knowledge/craftmypdf.md
 */

export interface TemplateDef {
  id: string;
  label: string;
  description: string;
  fields: Record<string, string>;
  sampleData: Record<string, unknown>;
}

// ---------------------------------------------------------------------------
// Easy Invoice
// ---------------------------------------------------------------------------

export const EASY: TemplateDef = {
  id: "27c77b235f2b4ee2",
  label: "easy",
  description:
    "Clean invoice with sender, client, invoice number, dates, line items with qty/price, discount %, tax %, gross total. Best for straightforward invoices.",
  fields: {
    invoice_number: "Invoice number (e.g. INV-2024-001)",
    date: "Invoice date (YYYY-MM-DD)",
    due_date: "Due date (YYYY-MM-DD)",
    currency: "Currency code (USD, EUR, GBP, etc.)",
    discount: "Discount percentage (number, e.g. 5)",
    tax: "Tax percentage (number, e.g. 7)",
    company_name: "Sender company name",
    email: "Sender email",
    client: "Client / bill-to name",
    client_address: "Client address line 1",
    client_address2: "Client address line 2",
    client_address3: "Client address line 3 / postcode",
    items: "Array of { description, quantity, unit_price, total }",
    gross_total: "Final total after discount + tax (number)",
  },
  sampleData: {
    invoice_number: "INV-2024-00123",
    date: "2024-06-15",
    due_date: "2024-07-15",
    currency: "EUR",
    discount: 5,
    tax: 19,
    company_name: "HealthyCo Medical Group",
    email: "billing@healthyco.example",
    client: "Metro Health Clinic",
    client_address: "123 Healthcare Blvd, Suite 400",
    client_address2: "Berlin",
    client_address3: "10115",
    items: [
      {
        description: "Cardiology consultation referral",
        quantity: 1,
        unit_price: 350,
        total: 350,
      },
      {
        description: "Diagnostic lab panel (blood work)",
        quantity: 3,
        unit_price: 85,
        total: 255,
      },
      {
        description: "ECG interpretation & report",
        quantity: 1,
        unit_price: 120,
        total: 120,
      },
    ],
    gross_total: 725,
  },
};

// ---------------------------------------------------------------------------
// Complex Invoice
// ---------------------------------------------------------------------------

export const COMPLEX: TemplateDef = {
  id: "a1577b235f240492",
  label: "complex",
  description:
    "Detailed invoice with sender, bill-to, invoice number, dates, line items with qty/price, footer text, logo, balance, currency symbol. Good for professional-looking invoices with branding.",
  fields: {
    company_name: "Sender company name",
    company_address: "Sender address",
    company_email: "Sender email",
    bill_to: "Bill-to entity name",
    bill_to_address: "Bill-to address",
    invoice_no: "Invoice number",
    invoice_date: "Invoice date (YYYY-MM-DD)",
    invoice_due_date: "Due date (YYYY-MM-DD)",
    footer: "Footer text (e.g. 'Thank you for your business')",
    balance: "Balance / credit adjustment (string)",
    logo: "Logo URL (or empty string to skip)",
    currency: "Currency symbol ($, €, £, etc.)",
    items: "Array of { description, qty, unitprice }",
  },
  sampleData: {
    company_name: "HealthyCo Medical Group",
    company_address: "456 Wellness Avenue, Munich 80331",
    company_email: "accounts@healthyco.example",
    bill_to: "Cardiology Specialists LLC",
    bill_to_address: "789 Heart Center Dr, Hamburg 20095",
    invoice_no: "INV-CMPLX-2024-0456",
    invoice_date: "2024-08-22",
    invoice_due_date: "2024-09-22",
    footer: "Payment due within 30 days. Thank you for your business.",
    balance: "0",
    logo: "",
    currency: "€",
    items: [
      { description: "Echocardiogram with Doppler", qty: 1, unitprice: 450 },
      {
        description: "Stress test supervision & interpretation",
        qty: 2,
        unitprice: 280,
      },
      {
        description: "Holter monitor analysis (24hr)",
        qty: 1,
        unitprice: 195,
      },
    ],
  },
};

// ---------------------------------------------------------------------------
// Horrible Invoice
// ---------------------------------------------------------------------------

export const HORRIBLE: TemplateDef = {
  id: "f7377b235f252398",
  label: "horrible",
  description:
    "Nested project-based layout with client object, project groups containing managers and sub-items. Designed to stress-test OCR/extraction. NOTE: renders JavaScript errors into the PDF when fields are missing/undefined — that's intentional for testing.",
  fields: {
    invoice_number: "Invoice number",
    date: "Invoice date (YYYY-MM-DD)",
    currency: "Currency code (USD, EUR, etc.)",
    total_amount: "Total amount (number)",
    client: "Object with { company_name, postcode, country }",
    items:
      "Array of { project, project_manager, sub_total_amount, item_lines: [{ name, man_hour, unit, unit_price, item_total }] }",
    gross_total: "Gross total (number)",
  },
  sampleData: {
    invoice_number: "INV-HOR-2024-789",
    date: "2024-03-10",
    currency: "USD",
    total_amount: 4580,
    client: {
      company_name: "Osiris Pte Ltd",
      postcode: "86000",
      country: "Singapore",
    },
    items: [
      {
        project: "Polaris",
        project_manager: "Louise Cole",
        sub_total_amount: 2400,
        item_lines: [
          {
            name: "Brand Guide",
            man_hour: 12,
            unit: "hour",
            unit_price: 120,
            item_total: 1440,
          },
          {
            name: "UX Audit",
            man_hour: 8,
            unit: "hour",
            unit_price: 120,
            item_total: 960,
          },
        ],
      },
      {
        project: "Vega",
        project_manager: "Marco Silva",
        sub_total_amount: 2180,
        item_lines: [
          {
            name: "API Integration",
            man_hour: 10,
            unit: "hour",
            unit_price: 140,
            item_total: 1400,
          },
          {
            name: "Load Testing",
            man_hour: 6,
            unit: "hour",
            unit_price: 130,
            item_total: 780,
          },
        ],
      },
    ],
    gross_total: 4580,
  },
};

// ---------------------------------------------------------------------------
// Registry
// ---------------------------------------------------------------------------

export const TEMPLATES: Record<string, TemplateDef> = {
  easy: EASY,
  complex: COMPLEX,
  horrible: HORRIBLE,
};

export const TEMPLATE_IDS = Object.keys(TEMPLATES);

export function getTemplate(key: string): TemplateDef | undefined {
  return TEMPLATES[key];
}
