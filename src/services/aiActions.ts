import type { SiteId } from './aiRetrieval';

export interface InvoiceDraftItem {
  description: string;
  qty: number;
  price: number;
}

export interface InvoiceDraft {
  docType: 'invoice' | 'quote';
  customerName: string;
  customerEmail?: string;
  currency: string;
  issueDate?: string;
  dueDate?: string;
  notes?: string;
  items: InvoiceDraftItem[];
}

export interface AiAction {
  type: 'create_invoice_draft';
  label: string;
  draft: InvoiceDraft;
  missing: string[];
}

const CREATE_RE = /\b(create|make|draft|new|generate|prepare|build|need|want|give me|can you)\b/i;
const DOC_RE = /\b(invoice|quote|quotation|estimate|proforma)\b/i;
const CURRENCY_RE = /\b(USD|ZWG|ZAR|ZiG)\b/i;

function clean(s: string): string { return s.replace(/\s+/g, ' ').trim(); }

function parseDocType(text: string): 'invoice' | 'quote' {
  const m = text.match(/\b(quote|quotation|estimate|proforma)\b/i);
  return m ? 'quote' : 'invoice';
}

function parseCurrency(text: string): string {
  const m = text.match(CURRENCY_RE);
  return (m ? m[1] : 'USD').toUpperCase();
}

function parseDate(text: string): string | undefined {
  const m = text.match(/\b(20\d{2}-\d{2}-\d{2})\b/);
  return m ? m[1] : undefined;
}

function parseCustomer(text: string): string {
  const patterns = [
    /\b(?:customer|client|bill\s*to|bill)\s*[:\-]\s*([^\n;,]{2,60})/i,
    /\b(?:for|to)\s+([A-Za-z][A-Za-z0-9 .&'-]{1,60}?)(?=\s*(?:[;\n]|$|\b(?:for|with|items?|total|currency|due|date|usd|zwg|zar|zig|notes?)\b|\d|[-*]\s))/i,
  ];
  for (const re of patterns) {
    const m = text.match(re);
    if (m) {
      const name = clean(m[1]).replace(/[;,.\-:]+$/, '').trim();
      if (name && !/^(an?|the|invoice|quote|quotation|draft|new|me|us)$/i.test(name)) return name;
    }
  }
  return '';
}

function parseItems(text: string): InvoiceDraftItem[] {
  const items: InvoiceDraftItem[] = [];
  const norm = text.replace(/\r/g, '');
  const lines = norm.split(/\n|;/).map((l) => l.trim()).filter(Boolean);
  for (const line of lines) {
    // 2 x Laptop @ 500 / 2 x Laptop at $500
    let m = line.match(/^[-*]?\s*(\d+(?:\.\d+)?)\s*(?:x|pcs|units?)\s+(.+?)\s*(?:@|at|for|=)\s*(?:USD|ZWG|ZAR|ZiG|\$|R)?\s*(\d+(?:\.\d+)?)\s*$/i);
    if (m) { items.push({ qty: Number(m[1]), description: clean(m[2]), price: Number(m[3]) }); continue; }
    // Laptop x2 @ 500
    m = line.match(/^[-*]?\s*(.+?)\s*(?:x|qty)\s*(\d+(?:\.\d+)?)\s*(?:@|at|for|=)\s*(?:USD|ZWG|ZAR|ZiG|\$|R)?\s*(\d+(?:\.\d+)?)\s*$/i);
    if (m) { items.push({ description: clean(m[1]), qty: Number(m[2]), price: Number(m[3]) }); continue; }
    // Laptop - $500 x 2 / Laptop: 500
    m = line.match(/^[-*]?\s*(.+?)\s*[-:]\s*(?:USD|ZWG|ZAR|ZiG|\$|R)?\s*(\d+(?:\.\d+)?)\s*(?:x\s*(\d+(?:\.\d+)?))?\s*$/i);
    if (m && !/^(create|make|draft|for|to|customer|client|currency|due|date|note|notes|bill)/i.test(m[1])) {
      items.push({ description: clean(m[1]), price: Number(m[2]), qty: m[3] ? Number(m[3]) : 1 });
      continue;
    }
  }
  // Inline comma format
  if (items.length === 0) {
    const parts = norm.split(/,(?![^(]*\))/).map((p) => clean(p));
    for (const part of parts) {
      let m = part.match(/(\d+(?:\.\d+)?)\s*(?:x|pcs|units?)\s+(.+?)\s*(?:@|at|for)\s*(?:USD|ZWG|ZAR|ZiG|\$|R)?\s*(\d+(?:\.\d+)?)/i);
      if (m) { items.push({ qty: Number(m[1]), description: clean(m[2]), price: Number(m[3]) }); continue; }
      m = part.match(/(.+?)\s+(?:@|at|for)\s*(?:USD|ZWG|ZAR|ZiG|\$|R)?\s*(\d+(?:\.\d+)?)(?:\s*(?:x|qty)\s*(\d+(?:\.\d+)?))?/i);
      if (m && m[1].split(/\s+/).length <= 8 && !/\b(invoice|quote|draft|create|make)\b/i.test(m[1])) {
        items.push({ description: clean(m[1].replace(/^(for|to)\s+/i,'')), price: Number(m[2]), qty: m[3] ? Number(m[3]) : 1 });
        continue;
      }
      m = part.match(/^(.+?)\s+(?:USD|ZWG|ZAR|ZiG|\$|R)?\s*(\d+(?:\.\d+)?)$/i);
      if (m && m[1].split(/\s+/).length <= 8 && !/^(create|make|draft|for|to|customer|client|currency|due|date|note|invoice|quote)/i.test(m[1]) && !/\b\d{4}-\d{2}-\d{2}\b/.test(m[1])) {
        items.push({ description: clean(m[1]), price: Number(m[2]), qty: 1 });
      }
    }
  }
  // Single item from natural text
  if (items.length === 0) {
    const m = norm.match(/\b(?:for|item|service)\s+([A-Za-z][A-Za-z0-9 /.-]{2,50}?)\s+(?:@|at|for)?\s*(?:USD|ZWG|ZAR|ZiG|\$|R)?\s*(\d+(?:\.\d+)?)\s*(?:usd|zwg|zar|zig)?\b/i);
    if (m) {
      const desc = clean(m[1]);
      if (!/^(an?\b|the\b)/i.test(desc) && desc.split(/\s+/).length <= 6 && !/^(john|jane|customer|client)$/i.test(desc)) {
        items.push({ description: desc, price: Number(m[2]), qty: 1 });
      }
    }
  }
  return items.filter((it) => it.description && it.qty > 0 && it.price >= 0).slice(0, 20);
}

const HOWTO_RE = /\b(how|what|where|when|why|can i|do i|help|explain|guide|steps?)\b/i;
export function detectInvoiceAction(siteId: SiteId, message: string): AiAction | null {
  if (siteId !== 'invoice') return null;
  const hasDocWord = DOC_RE.test(message);
  const explicit = /\b(create|make|draft|generate|build|prepare|need|want|give me)\b/i.test(message);
  const hasPrice = /(?:\$|USD|ZWG|ZAR|ZiG|\b\d+(?:\.\d{1,2})?\b)/i.test(message);
  const hasLineItem = /\n\s*[-*]/.test(message) || /\d+\s*x\s+/i.test(message) || /@\s*\d/.test(message) || /\s[-:]\s*\$?\d/.test(message);
  const hasCustomer = /\b(?:for|to|customer|client|bill)\s*[:\-]?\s*[A-Za-z]/i.test(message);
  const isHowTo = /\b(how do i|how can i|how to|what is|what are|where do i|where can i|help me|explain|can you explain|guide me|steps to)\b/i.test(message);
  const looksLikeSpec = (hasLineItem && hasPrice) || (hasCustomer && hasPrice) || (hasDocWord && hasCustomer && explicit);

  // Accept explicit doc requests, or follow-up spec messages that look like invoice details.
  if (!( (explicit && hasDocWord) || looksLikeSpec )) return null;
  // Don't hijack how-to/help questions unless the user clearly included draft details.
  if (isHowTo && !(hasLineItem && hasPrice)) return null;

  const docType = parseDocType(message);
  const customerName = parseCustomer(message);
  const currency = parseCurrency(message);
  const issueDate = new Date().toISOString().slice(0, 10);
  const dueDate = parseDate(message);
  const items = parseItems(message);

  const missing: string[] = [];
  if (!customerName) missing.push('customer name');
  if (items.length === 0) missing.push('line items (e.g. "2 x Website design @ 500")');

  const draft: InvoiceDraft = {
    docType,
    customerName,
    currency,
    issueDate,
    ...(dueDate ? { dueDate } : {}),
    items,
  };

  return {
    type: 'create_invoice_draft',
    label: docType === 'quote' ? 'Create quote draft' : 'Create invoice draft',
    draft,
    missing,
  };
}

export function summarizeDraft(draft: InvoiceDraft): string {
  const total = draft.items.reduce((s, it) => s + it.qty * it.price, 0);
  const lines = [
    `${draft.docType === 'quote' ? 'Quote' : 'Invoice'} draft`,
    `Customer: ${draft.customerName || '(missing)'}`,
    `Currency: ${draft.currency}`,
    `Date: ${draft.issueDate || 'today'}`,
    ...(draft.dueDate ? [`Due: ${draft.dueDate}`] : []),
    '',
    'Items:',
    ...(draft.items.length
      ? draft.items.map((it, i) => `${i + 1}. ${it.description} � ${it.qty} x ${draft.currency} ${it.price.toFixed(2)} = ${draft.currency} ${(it.qty * it.price).toFixed(2)}`)
      : ['- (no items yet)']),
    '',
    `Total: ${draft.currency} ${total.toFixed(2)}`,
  ];
  return lines.join('\n');
}
