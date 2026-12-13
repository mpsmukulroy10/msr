import type { AppLang } from '../i18n/translations';
import type { PartyType } from '../types/erp';

export interface ParsedPartyCsvRow {
  rowNumber: number;
  name: string;
  party_type: PartyType;
  contact_person: string;
  phone: string;
  email: string;
  tax_id: string;
  address: string;
  opening_balance_type: 'NONE' | 'DUE' | 'ADVANCE';
  opening_balance: number;
  credit_limit: number;
  is_active: boolean;
  valid: boolean;
  error?: string;
}

export interface ParsedPartyCsvResult {
  headers: string[];
  rows: ParsedPartyCsvRow[];
  validCount: number;
  invalidCount: number;
}

function normalizeHeaderKey(raw: string): string {
  return raw
    .replace(/^\uFEFF/, '')
    .trim()
    .toLowerCase()
    .replace(/[\s\-./()]+/g, '_')
    .replace(/^_+|_+$/g, '');
}

function detectDelimiter(text: string): ',' | ';' | '\t' {
  const firstLine = text.split(/\r?\n/, 1)[0] || '';
  let inQuotes = false;
  let commas = 0;
  let semis = 0;
  let tabs = 0;
  for (let i = 0; i < firstLine.length; i++) {
    const ch = firstLine[i];
    if (ch === '"') {
      inQuotes = !inQuotes;
    } else if (!inQuotes) {
      if (ch === ',') commas += 1;
      else if (ch === ';') semis += 1;
      else if (ch === '\t') tabs += 1;
    }
  }
  if (tabs > commas && tabs > semis) return '\t';
  if (semis > commas) return ';';
  return ',';
}

export function parseCsvMatrix(rawText: string): string[][] {
  const cleanText = rawText.replace(/^\uFEFF/, '');
  const delimiter = detectDelimiter(cleanText);
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = '';
  let inQuotes = false;

  for (let i = 0; i < cleanText.length; i++) {
    const ch = cleanText[i];
    const next = cleanText[i + 1];

    if (inQuotes) {
      if (ch === '"' && next === '"') {
        cell += '"';
        i += 1;
      } else if (ch === '"') {
        inQuotes = false;
      } else {
        cell += ch;
      }
      continue;
    }

    if (ch === '"') {
      inQuotes = true;
    } else if (ch === delimiter) {
      row.push(cell.trim());
      cell = '';
    } else if (ch === '\r' && next === '\n') {
      row.push(cell.trim());
      if (row.some((c) => c !== '')) rows.push(row);
      row = [];
      cell = '';
      i += 1;
    } else if (ch === '\n' || ch === '\r') {
      row.push(cell.trim());
      if (row.some((c) => c !== '')) rows.push(row);
      row = [];
      cell = '';
    } else {
      cell += ch;
    }
  }

  row.push(cell.trim());
  if (row.some((c) => c !== '')) rows.push(row);
  return rows;
}

type CanonicalField =
  | 'name'
  | 'party_type'
  | 'contact_person'
  | 'phone'
  | 'email'
  | 'tax_id'
  | 'address'
  | 'opening_balance_type'
  | 'opening_balance'
  | 'credit_limit'
  | 'status';

const HEADER_ALIASES: Record<string, CanonicalField> = {
  name: 'name',
  party_name: 'name',
  customer_name: 'name',
  supplier_name: 'name',
  full_name: 'name',
  নাম: 'name',
  কাস্টমারের_নাম: 'name',
  সাপ্লায়ারের_নাম: 'name',
  পার্টির_নাম: 'name',

  party_type: 'party_type',
  type: 'party_type',
  role: 'party_type',
  ধরন: 'party_type',
  রোল: 'party_type',

  contact_person: 'contact_person',
  contactperson: 'contact_person',
  contact: 'contact_person',
  যোগাযোগকারী: 'contact_person',

  phone: 'phone',
  mobile: 'phone',
  phone_number: 'phone',
  mobile_number: 'phone',
  contact_no: 'phone',
  ফোন: 'phone',
  মোবাইল: 'phone',

  email: 'email',
  mail: 'email',
  ইমেইল: 'email',

  tax_id: 'tax_id',
  taxid: 'tax_id',
  gst: 'tax_id',
  gst_id: 'tax_id',
  tin: 'tax_id',
  nid: 'tax_id',
  জিএসটি_আইডি: 'tax_id',
  ট্যাক্স_আইডি: 'tax_id',

  address: 'address',
  location: 'address',
  ঠিকানা: 'address',

  opening_balance_type: 'opening_balance_type',
  balance_type: 'opening_balance_type',
  opening_type: 'opening_balance_type',
  ব্যালেন্সের_ধরন: 'opening_balance_type',

  opening_balance: 'opening_balance',
  openingbalance: 'opening_balance',
  opening: 'opening_balance',
  প্রারম্ভিক_ব্যালেন্স: 'opening_balance',

  credit_limit: 'credit_limit',
  creditlimit: 'credit_limit',
  ক্রেডিট_লিমিট: 'credit_limit',

  status: 'status',
  is_active: 'status',
  active: 'status',
  অবস্থা: 'status',
};

function parsePartyTypeValue(raw: string, fallback: 'CUSTOMER' | 'SUPPLIER'): PartyType {
  const v = raw.trim().toUpperCase();
  if (!v) return fallback;
  if (v === 'CUSTOMER' || v === 'CUST' || raw.includes('কাস্টমার') || raw.includes('গ্রাহক')) return 'CUSTOMER';
  if (v === 'SUPPLIER' || v === 'SUPP' || v === 'VENDOR' || raw.includes('সাপ্লায়ার') || raw.includes('সরবরাহকারী')) {
    return 'SUPPLIER';
  }
  if (v === 'BOTH' || raw.includes('উভয়')) return 'BOTH';
  return fallback;
}

function parseNumericValue(raw: string): number {
  const cleaned = raw.replace(/[৳$,\s]/g, '').trim();
  if (!cleaned) return 0;
  const n = Number(cleaned);
  return Number.isFinite(n) ? n : NaN;
}

function parseOpeningType(
  rawType: string,
  rawAmount: number,
  partyType: PartyType
): { type: 'NONE' | 'DUE' | 'ADVANCE'; amount: number } {
  if (!Number.isFinite(rawAmount) || rawAmount === 0) {
    return { type: 'NONE', amount: 0 };
  }
  const upper = rawType.trim().toUpperCase();
  if (upper === 'NONE' || upper === 'ZERO' || rawType.includes('নেই') || rawType.includes('শূন্য')) {
    return { type: 'NONE', amount: 0 };
  }
  if (
    upper === 'ADVANCE' ||
    upper === 'CUSTOMER_ADVANCE' ||
    upper === 'SUPPLIER_ADVANCE' ||
    rawType.includes('অগ্রিম')
  ) {
    return { type: 'ADVANCE', amount: Math.abs(rawAmount) };
  }
  if (
    upper === 'DUE' ||
    upper === 'CUSTOMER_DUE' ||
    upper === 'SUPPLIER_DUE' ||
    upper === 'PAYABLE' ||
    upper === 'RECEIVABLE' ||
    rawType.includes('বকেয়া')
  ) {
    return { type: 'DUE', amount: Math.abs(rawAmount) };
  }

  // If balance type omitted:
  // Positive defaults to DUE; negative follows internal convention for re-imported exports
  if (rawAmount < 0) {
    return { type: partyType === 'SUPPLIER' ? 'DUE' : 'ADVANCE', amount: Math.abs(rawAmount) };
  }
  return { type: 'DUE', amount: Math.abs(rawAmount) };
}

function parseActiveStatus(raw: string): boolean {
  const v = raw.trim().toUpperCase();
  if (!v) return true;
  if (v === 'INACTIVE' || v === 'FALSE' || v === 'NO' || v === '0' || raw.includes('নিষ্ক্রিয়')) {
    return false;
  }
  return true;
}

export function parsePartiesCsv(
  rawText: string,
  defaultMode: 'CUSTOMER' | 'SUPPLIER',
  lang: AppLang
): ParsedPartyCsvResult {
  const matrix = parseCsvMatrix(rawText);
  if (matrix.length < 2) {
    return { headers: matrix[0] || [], rows: [], validCount: 0, invalidCount: 0 };
  }

  const rawHeaders = matrix[0];
  const colIndexByField = new Map<CanonicalField, number>();
  rawHeaders.forEach((h, idx) => {
    const mapped = HEADER_ALIASES[normalizeHeaderKey(h)];
    if (mapped && !colIndexByField.has(mapped)) {
      colIndexByField.set(mapped, idx);
    }
  });

  const getCell = (cells: string[], field: CanonicalField): string => {
    const idx = colIndexByField.get(field);
    return idx === undefined ? '' : (cells[idx] ?? '').trim();
  };

  const rows: ParsedPartyCsvRow[] = [];
  let validCount = 0;
  let invalidCount = 0;

  for (let i = 1; i < matrix.length; i++) {
    const cells = matrix[i];
    if (cells.every((c) => !c.trim())) continue;

    const name = getCell(cells, 'name');
    const party_type = parsePartyTypeValue(getCell(cells, 'party_type'), defaultMode);
    const contact_person = getCell(cells, 'contact_person');
    const phone = getCell(cells, 'phone');
    const email = getCell(cells, 'email');
    const tax_id = getCell(cells, 'tax_id');
    const address = getCell(cells, 'address');
    const rawBal = parseNumericValue(getCell(cells, 'opening_balance'));
    const rawLimit = parseNumericValue(getCell(cells, 'credit_limit'));
    const statusRaw = getCell(cells, 'status');
    const openRawType = getCell(cells, 'opening_balance_type');

    let error = '';
    if (!name) {
      error = lang === 'bn' ? 'নাম (Name) খালি আছে' : 'Name is required';
    } else if (Number.isNaN(rawBal)) {
      error = lang === 'bn' ? 'প্রারম্ভিক ব্যালেন্স সংখ্যা হতে হবে' : 'Opening balance must be a number';
    } else if (Number.isNaN(rawLimit) || rawLimit < 0) {
      error = lang === 'bn' ? 'ক্রেডিট লিমিট সঠিক সংখ্যা নয়' : 'Credit limit must be a non-negative number';
    }

    const opening = parseOpeningType(openRawType, Number.isNaN(rawBal) ? 0 : rawBal, party_type);
    const valid = !error;
    if (valid) validCount += 1;
    else invalidCount += 1;

    rows.push({
      rowNumber: i + 1,
      name,
      party_type,
      contact_person,
      phone,
      email,
      tax_id,
      address,
      opening_balance_type: opening.type,
      opening_balance: opening.amount,
      credit_limit: Number.isNaN(rawLimit) ? 0 : Math.max(0, rawLimit),
      is_active: parseActiveStatus(statusRaw),
      valid,
      error: error || undefined,
    });
  }

  return { headers: rawHeaders, rows, validCount, invalidCount };
}

function escapeCsvCell(val: string | number): string {
  let str = String(val ?? '');
  if (/^[=+\-@\t\r]/.test(str)) {
    str = `'${str}`;
  }
  if (/[",\r\n]/.test(str)) {
    return `"${str.replace(/"/g, '""')}"`;
  }
  return str;
}

export function downloadSamplePartiesCsv(mode: 'CUSTOMER' | 'SUPPLIER', lang: AppLang): void {
  const isCust = mode === 'CUSTOMER';
  const headers =
    lang === 'bn'
      ? [
          'নাম',
          'ধরন',
          'যোগাযোগকারী',
          'ফোন',
          'ইমেইল',
          'ট্যাক্স_আইডি',
          'ঠিকানা',
          'ব্যালেন্সের_ধরন',
          'প্রারম্ভিক_ব্যালেন্স',
          'ক্রেডিট_লিমিট',
          'অবস্থা',
        ]
      : [
          'Name',
          'Type',
          'Contact Person',
          'Phone',
          'Email',
          'Tax ID',
          'Address',
          'Opening Balance Type',
          'Opening Balance',
          'Credit Limit',
          'Status',
        ];

  const sampleRows = isCust
    ? [
        [
          lang === 'bn' ? 'রহমান রাইস ট্রেডার্স' : 'Rahman Rice Traders',
          'CUSTOMER',
          lang === 'bn' ? 'আব্দুর রহমান' : 'Abdur Rahman',
          '01711000001',
          'rahman@example.com',
          '',
          lang === 'bn' ? 'বাবুবাজার, ঢাকা' : 'Babubazar, Dhaka',
          'DUE',
          '15000',
          '100000',
          'ACTIVE',
        ],
        [
          lang === 'bn' ? 'মদিনা চাল ভান্ডার' : 'Madina Rice Store',
          'CUSTOMER',
          lang === 'bn' ? 'করিম উদ্দিন' : 'Karim Uddin',
          '01811000002',
          '',
          '',
          lang === 'bn' ? 'বগুড়া সদর' : 'Bogura Sadar',
          'NONE',
          '0',
          '50000',
          'ACTIVE',
        ],
      ]
    : [
        [
          lang === 'bn' ? 'মেসার্স সোনার বাংলা এগ্রো' : 'M/S Sonar Bangla Agro',
          'SUPPLIER',
          lang === 'bn' ? 'হাবিবুর রহমান' : 'Habibur Rahman',
          '01712000001',
          'sonarbangla@example.com',
          '',
          lang === 'bn' ? 'নওগাঁ সদর' : 'Naogaon Sadar',
          'DUE',
          '25000',
          '0',
          'ACTIVE',
        ],
        [
          lang === 'bn' ? 'পদ্মা ধান আড়ত' : 'Padma Paddy Arat',
          'SUPPLIER',
          lang === 'bn' ? 'সালাম মিয়া' : 'Salam Mia',
          '01912000002',
          '',
          '',
          lang === 'bn' ? 'শেরপুর, বগুড়া' : 'Sherpur, Bogura',
          'ADVANCE',
          '10000',
          '0',
          'ACTIVE',
        ],
      ];

  const csvContent =
    '\uFEFF' +
    [headers, ...sampleRows].map((row) => row.map((cell) => escapeCsvCell(cell)).join(',')).join('\r\n');

  const blob = new Blob([csvContent], { type: 'text/csv;charset=utf-8;' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = `${isCust ? 'Customers' : 'Suppliers'}-Sample-Template.csv`;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);
}
