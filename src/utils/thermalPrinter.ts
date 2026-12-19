import type { AppLang } from '../i18n/translations';
import type { DirectPaddySale, PaddyPurchase, SalesInvoice } from '../types/erp';
import { getCompanyBranding } from './companySettings';

export type ThermalPaperWidth = '58mm' | '80mm';

export interface ThermalReceiptMetaRow {
  label: string;
  value: string;
}

export interface ThermalReceiptItemRow {
  name: string;
  detail?: string;
  qty: string;
  amount?: string;
}

export interface ThermalReceiptTotalRow {
  label: string;
  value: string;
  emphasize?: boolean;
}

export interface ThermalReceiptData {
  lang: AppLang;
  companyName: string;
  companyAddress?: string;
  companyPhone?: string;
  companyTaxId?: string;
  title: string;
  docNo: string;
  dateText: string;
  meta: ThermalReceiptMetaRow[];
  items: ThermalReceiptItemRow[];
  totals: ThermalReceiptTotalRow[];
  footerNote?: string;
  qrText?: string;
}

const WIDTH_STORAGE_KEY = 'sonagrain_thermal_width';

export function getStoredThermalWidth(): ThermalPaperWidth {
  if (typeof window === 'undefined') return '58mm';
  try {
    const raw = localStorage.getItem(WIDTH_STORAGE_KEY);
    return raw === '80mm' ? '80mm' : '58mm';
  } catch {
    return '58mm';
  }
}

export function setStoredThermalWidth(width: ThermalPaperWidth): void {
  if (typeof window === 'undefined') return;
  try {
    localStorage.setItem(WIDTH_STORAGE_KEY, width);
  } catch {
    // ignore storage errors
  }
}

function escapeHtml(raw: unknown): string {
  return String(raw ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function formatDateTime(iso: string, lang: AppLang): string {
  try {
    const d = new Date(iso);
    if (Number.isNaN(d.getTime())) return iso;
    return d.toLocaleString(lang === 'bn' ? 'bn-BD' : 'en-GB', {
      day: '2-digit',
      month: 'short',
      year: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
    });
  } catch {
    return iso;
  }
}

function fmtMoney(n: number): string {
  return `৳${Number(n || 0).toLocaleString('en-IN', { maximumFractionDigits: 2 })}`;
}

function fmtNum(n: number): string {
  return Number(n || 0).toLocaleString('en-IN', { maximumFractionDigits: 2 });
}

export function buildSalesInvoiceThermalReceipt(inv: SalesInvoice, lang: AppLang): ThermalReceiptData {
  const isBn = lang === 'bn';
  const brand = getCompanyBranding(lang);
  const items: ThermalReceiptItemRow[] = (inv.items || []).map((line) => {
    const bags = Number(line.bag_count || 0);
    const kg = Number(line.qty_kg || 0);
    const pack = Number(line.pack_size_kg || 0);
    const qtyParts: string[] = [];
    if (bags > 0) qtyParts.push(`${fmtNum(bags)} ${isBn ? 'বস্তা' : 'bag'}${pack > 0 ? `×${fmtNum(pack)}` : ''}`);
    qtyParts.push(`${fmtNum(kg)} kg`);
    const rateLabel =
      bags > 0 && Number(line.rate_per_bag || 0) > 0
        ? `${fmtMoney(Number(line.rate_per_bag))}/${isBn ? 'বস্তা' : 'bag'}`
        : `${fmtMoney(Number(line.rate_per_kg || 0))}/kg`;
    return {
      name: line.item_name || `#${line.item_id}`,
      detail: `${line.warehouse_name ? `${line.warehouse_name} · ` : ''}${rateLabel}`,
      qty: qtyParts.join(' · '),
      amount: fmtMoney(line.line_total),
    };
  });

  const returnedAmt = Number(inv.returned_amount || 0);
  const netTotal = Math.max(0, Number(inv.total_amount || 0) - returnedAmt);
  const due = Math.max(0, netTotal - Number(inv.paid_amount || 0));

  const totals: ThermalReceiptTotalRow[] = [
    { label: isBn ? 'সাবটোটাল' : 'Subtotal', value: fmtMoney(inv.subtotal_amount) },
  ];
  if (Number(inv.discount_amount || 0) > 0) {
    totals.push({ label: isBn ? 'ডিসকাউন্ট' : 'Discount', value: `-${fmtMoney(inv.discount_amount)}` });
  }
  if (Number(inv.tax_amount || 0) > 0) {
    totals.push({ label: isBn ? 'ভ্যাট/ট্যাক্স' : 'Tax', value: fmtMoney(inv.tax_amount) });
  }
  if (returnedAmt > 0) {
    totals.push({ label: isBn ? 'ফেরত সমন্বয়' : 'Returns', value: `-${fmtMoney(returnedAmt)}` });
  }
  totals.push({ label: isBn ? 'মোট বিল' : 'Net Total', value: fmtMoney(netTotal), emphasize: true });
  totals.push({ label: isBn ? 'পরিশোধিত' : 'Paid', value: fmtMoney(inv.paid_amount) });
  totals.push({ label: isBn ? 'বকেয়া' : 'Balance Due', value: fmtMoney(due), emphasize: due > 0 });

  return {
    lang,
    companyName: brand.name,
    companyAddress: brand.address,
    companyPhone: brand.phone,
    companyTaxId: brand.taxId,
    title: isBn ? 'বিক্রয় মেমো (চাল/উপজাত)' : 'Sales Memo (Rice/Byproduct)',
    docNo: inv.invoice_no,
    dateText: formatDateTime(inv.created_at, lang),
    meta: [
      { label: isBn ? 'ক্রেতা' : 'Customer', value: inv.customer_name || `#${inv.customer_id}` },
      ...(inv.vehicle_no ? [{ label: isBn ? 'গাড়ি নং' : 'Vehicle', value: inv.vehicle_no }] : []),
      { label: isBn ? 'অবস্থা' : 'Status', value: inv.payment_status },
    ],
    items,
    totals,
    qrText: inv.qr_code_uid || inv.invoice_no,
    footerNote: isBn ? 'আমাদের সাথে ব্যবসা করার জন্য ধন্যবাদ।' : 'Thank you for your business.',
  };
}

export function buildPaddySaleThermalReceipt(sale: DirectPaddySale, lang: AppLang): ThermalReceiptData {
  const isBn = lang === 'bn';
  const brand = getCompanyBranding(lang);
  const returnedAmt = Number(sale.returned_amount || 0);
  const netTotal = Math.max(0, Number(sale.total_amount || 0) - returnedAmt);
  const due = Math.max(0, netTotal - Number(sale.paid_amount || 0));
  const payWeight = Number(sale.payment_weight_kg || sale.qty_kg || 0);
  const unitKg = Number(sale.settlement_unit_kg || 0);
  const unitRate = Number(sale.settlement_rate || 0);
  const rateText =
    unitKg > 0 && unitRate > 0
      ? `${fmtMoney(unitRate)} / ${fmtNum(unitKg)} kg`
      : `${fmtMoney(Number(sale.rate_per_kg || 0))} / kg`;

  const qtyParts: string[] = [];
  if (Number(sale.bag_count || 0) > 0) qtyParts.push(`${fmtNum(Number(sale.bag_count))} ${isBn ? 'বস্তা' : 'bags'}`);
  qtyParts.push(`${fmtNum(payWeight)} kg`);

  const totals: ThermalReceiptTotalRow[] = [
    { label: isBn ? 'মোট বিক্রয়' : 'Total Sale', value: fmtMoney(sale.total_amount) },
  ];
  if (returnedAmt > 0) {
    totals.push({ label: isBn ? 'ফেরত সমন্বয়' : 'Returns', value: `-${fmtMoney(returnedAmt)}` });
  }
  totals.push({ label: isBn ? 'নিট মোট' : 'Net Total', value: fmtMoney(netTotal), emphasize: true });
  totals.push({ label: isBn ? 'প্রাপ্ত টাকা' : 'Received', value: fmtMoney(sale.paid_amount) });
  totals.push({ label: isBn ? 'বকেয়া' : 'Balance Due', value: fmtMoney(due), emphasize: due > 0 });

  return {
    lang,
    companyName: brand.name,
    companyAddress: brand.address,
    companyPhone: brand.phone,
    companyTaxId: brand.taxId,
    title: isBn ? 'ধান বিক্রয় স্লিপ' : 'Direct Paddy Sale Slip',
    docNo: sale.sale_no,
    dateText: formatDateTime(sale.created_at, lang),
    meta: [
      { label: isBn ? 'ক্রেতা' : 'Customer', value: sale.customer_name || `#${sale.customer_id}` },
      ...(sale.warehouse_name ? [{ label: isBn ? 'গোডাউন' : 'Godown', value: sale.warehouse_name }] : []),
      ...(sale.vehicle_no ? [{ label: isBn ? 'গাড়ি নং' : 'Vehicle', value: sale.vehicle_no }] : []),
      ...(sale.challan_no ? [{ label: isBn ? 'চালান নং' : 'Challan', value: sale.challan_no }] : []),
      { label: isBn ? 'অবস্থা' : 'Status', value: sale.payment_status },
    ],
    items: [
      {
        name: sale.item_name || (isBn ? 'ধান' : 'Paddy'),
        detail: `${rateText}${Number(sale.moisture_pct || 0) > 0 ? ` · ${isBn ? 'আর্দ্রতা' : 'Moist'} ${sale.moisture_pct}%` : ''}`,
        qty: qtyParts.join(' · '),
        amount: fmtMoney(sale.total_amount),
      },
    ],
    totals,
    qrText: sale.qr_code_uid || sale.sale_no,
    footerNote: isBn ? 'আমাদের সাথে ব্যবসা করার জন্য ধন্যবাদ।' : 'Thank you for your business.',
  };
}

export function buildPaddyPurchaseThermalReceipt(
  p: PaddyPurchase,
  lang: AppLang,
  opts?: { hideFinancials?: boolean }
): ThermalReceiptData {
  const isBn = lang === 'bn';
  const hideFinancials = Boolean(opts?.hideFinancials);
  const brand = getCompanyBranding(lang);
  const payWeight = Number(p.payment_weight_kg || p.received_weight_kg || 0);
  const unitKg = Number(p.settlement_unit_kg || 0);
  const unitRate = Number(p.settlement_rate || 0);
  const returnedAmt = Number(p.returned_amount || 0);
  const netPayable = Math.max(0, Number(p.total_payable || 0) - returnedAmt);
  const due = Math.max(0, netPayable - Number(p.paid_amount || 0));

  const bagDetailParts: string[] = [];
  if (Number(p.jute_bag_count || 0) > 0) bagDetailParts.push(`${isBn ? 'পাট' : 'Jute'}: ${p.jute_bag_count}`);
  if (Number(p.plastic_bag_count || 0) > 0) bagDetailParts.push(`${isBn ? 'প্লাস্টিক' : 'Plastic'}: ${p.plastic_bag_count}`);

  const rateText =
    p.pricing_status === 'PENDING_RATE'
      ? isBn
        ? 'দর অপেক্ষমাণ'
        : 'Rate Pending'
      : unitKg > 0 && unitRate > 0
      ? `${fmtMoney(unitRate)} / ${fmtNum(unitKg)} kg`
      : `${fmtMoney(Number(p.rate_per_kg || 0))} / kg`;

  const totals: ThermalReceiptTotalRow[] = [];
  if (!hideFinancials) {
    if (p.pricing_status === 'PENDING_RATE') {
      totals.push({
        label: isBn ? 'মূল্য অবস্থা' : 'Pricing',
        value: isBn ? 'দর নির্ধারণ বাকি' : 'Pending Rate',
        emphasize: true,
      });
    } else {
      totals.push({ label: isBn ? 'মোট মূল্য' : 'Total Payable', value: fmtMoney(p.total_payable) });
      if (returnedAmt > 0) {
        totals.push({ label: isBn ? 'ফেরত সমন্বয়' : 'Returns', value: `-${fmtMoney(returnedAmt)}` });
      }
      totals.push({ label: isBn ? 'নিট প্রদেয়' : 'Net Payable', value: fmtMoney(netPayable), emphasize: true });
      totals.push({ label: isBn ? 'পরিশোধিত' : 'Paid', value: fmtMoney(p.paid_amount) });
      totals.push({ label: isBn ? 'বকেয়া' : 'Balance Due', value: fmtMoney(due), emphasize: due > 0 });
    }
  } else {
    totals.push({
      label: isBn ? 'প্রাপ্ত ওজন' : 'Received Weight',
      value: `${fmtNum(p.received_weight_kg)} kg`,
      emphasize: true,
    });
    totals.push({
      label: isBn ? 'মোট বস্তা' : 'Total Bags',
      value: `${fmtNum(p.bag_count)}`,
      emphasize: true,
    });
  }

  return {
    lang,
    companyName: brand.name,
    companyAddress: brand.address,
    companyPhone: brand.phone,
    companyTaxId: brand.taxId,
    title: isBn ? (hideFinancials ? 'ওয়েব্রিজ / রিসিভ স্লিপ' : 'ধান ক্রয় স্লিপ') : hideFinancials ? 'Weighbridge Receive Slip' : 'Paddy Purchase Slip',
    docNo: p.purchase_no,
    dateText: formatDateTime(p.created_at, lang),
    meta: [
      { label: isBn ? 'সরবরাহকারী' : 'Supplier', value: p.supplier_name || `#${p.supplier_id}` },
      ...(p.warehouse_name ? [{ label: isBn ? 'গোডাউন' : 'Godown', value: p.warehouse_name }] : []),
      ...(p.vehicle_no ? [{ label: isBn ? 'গাড়ি নং' : 'Vehicle', value: p.vehicle_no }] : []),
      ...(p.challan_no ? [{ label: isBn ? 'চালান নং' : 'Challan', value: p.challan_no }] : []),
      ...(Number(p.moisture_pct || 0) > 0
        ? [{ label: isBn ? 'আর্দ্রতা' : 'Moisture', value: `${p.moisture_pct}%` }]
        : []),
    ],
    items: [
      {
        name: p.item_name || (isBn ? 'ধান' : 'Paddy'),
        detail: [bagDetailParts.join(', '), !hideFinancials ? rateText : ''].filter(Boolean).join(' · '),
        qty: `${fmtNum(p.bag_count)} ${isBn ? 'বস্তা' : 'bags'} · ${fmtNum(hideFinancials ? p.received_weight_kg : payWeight)} kg`,
        amount: hideFinancials || p.pricing_status === 'PENDING_RATE' ? undefined : fmtMoney(p.total_payable),
      },
    ],
    totals,
    qrText: p.qr_code_uid || p.purchase_no,
    footerNote: isBn ? 'ওজন ও মান যাচাইকৃত স্লিপ।' : 'Weight and quality verified slip.',
  };
}

function buildThermalReceiptHtml(receipt: ThermalReceiptData, width: ThermalPaperWidth): string {
  const is58 = width === '58mm';
  const paperWidth = is58 ? '58mm' : '80mm';
  const bodyWidth = is58 ? '52mm' : '72mm';
  const baseFont = is58 ? '11px' : '12px';

  const metaHtml = receipt.meta
    .map(
      (m) =>
        `<div class="row"><span>${escapeHtml(m.label)}:</span><span class="val">${escapeHtml(m.value)}</span></div>`
    )
    .join('');

  const itemsHtml = receipt.items
    .map(
      (it) => `
      <div class="item">
        <div class="item-top">
          <span class="item-name">${escapeHtml(it.name)}</span>
          ${it.amount ? `<span class="item-amt">${escapeHtml(it.amount)}</span>` : ''}
        </div>
        <div class="item-sub">${escapeHtml(it.qty)}${it.detail ? ` &middot; ${escapeHtml(it.detail)}` : ''}</div>
      </div>`
    )
    .join('');

  const totalsHtml = receipt.totals
    .map(
      (row) =>
        `<div class="row${row.emphasize ? ' emph' : ''}"><span>${escapeHtml(row.label)}</span><span class="val">${escapeHtml(row.value)}</span></div>`
    )
    .join('');

  return `<!doctype html>
<html lang="${receipt.lang}">
<head>
  <meta charset="UTF-8" />
  <title>${escapeHtml(receipt.docNo)}</title>
  <style>
    @page { size: ${paperWidth} auto; margin: 0; }
    * { box-sizing: border-box; }
    html, body {
      margin: 0;
      padding: 0;
      background: #fff;
      color: #000;
      font-family: "Hind Siliguri", "Noto Sans Bengali", "DM Sans", Arial, sans-serif;
      font-size: ${baseFont};
      line-height: 1.35;
      -webkit-print-color-adjust: exact;
    }
    .sheet {
      width: ${bodyWidth};
      margin: 0 auto;
      padding: 3mm 1mm 6mm;
    }
    .center { text-align: center; }
    .brand { font-size: ${is58 ? '14px' : '16px'}; font-weight: 700; margin: 0 0 2px; }
    .muted { font-size: ${is58 ? '9.5px' : '10.5px'}; margin: 1px 0; }
    .title { font-size: ${is58 ? '11.5px' : '12.5px'}; font-weight: 700; margin: 4px 0 2px; }
    .hr { border-top: 1px dashed #000; margin: 5px 0; }
    .hr-solid { border-top: 1.5px solid #000; margin: 5px 0; }
    .row { display: flex; justify-content: space-between; gap: 6px; margin: 2px 0; }
    .row .val { font-weight: 600; text-align: right; word-break: break-word; }
    .row.emph { font-weight: 700; font-size: ${is58 ? '12.5px' : '13.5px'}; margin-top: 3px; }
    .item { margin: 4px 0; }
    .item-top { display: flex; justify-content: space-between; gap: 6px; font-weight: 600; }
    .item-name { flex: 1; }
    .item-amt { white-space: nowrap; }
    .item-sub { font-size: ${is58 ? '9.5px' : '10.5px'}; color: #111; }
    .qr { font-family: monospace; font-size: 9px; margin-top: 4px; word-break: break-all; }
    .footer { font-size: ${is58 ? '9.5px' : '10.5px'}; text-align: center; margin-top: 6px; }
  </style>
</head>
<body>
  <div class="sheet">
    <div class="center">
      <div class="brand">${escapeHtml(receipt.companyName)}</div>
      ${receipt.companyAddress ? `<div class="muted">${escapeHtml(receipt.companyAddress)}</div>` : ''}
      ${receipt.companyPhone ? `<div class="muted">${escapeHtml(receipt.companyPhone)}</div>` : ''}
      ${receipt.companyTaxId ? `<div class="muted">${escapeHtml(receipt.companyTaxId)}</div>` : ''}
      <div class="title">${escapeHtml(receipt.title)}</div>
      <div class="muted"><strong>${escapeHtml(receipt.docNo)}</strong></div>
      <div class="muted">${escapeHtml(receipt.dateText)}</div>
    </div>
    <div class="hr"></div>
    ${metaHtml}
    <div class="hr"></div>
    ${itemsHtml}
    <div class="hr-solid"></div>
    ${totalsHtml}
    <div class="hr"></div>
    ${receipt.qrText ? `<div class="center qr">REF: ${escapeHtml(receipt.qrText)}</div>` : ''}
    ${receipt.footerNote ? `<div class="footer">${escapeHtml(receipt.footerNote)}</div>` : ''}
  </div>
</body>
</html>`;
}

/**
 * Prints a 58mm or 80mm thermal slip via a hidden iframe (safe inside AI Studio iframes,
 * desktop browsers, and Android WebView — never uses window.open or window.alert).
 */
export function printThermalViaIframe(receipt: ThermalReceiptData, width: ThermalPaperWidth): Promise<void> {
  return new Promise((resolve, reject) => {
    try {
      const iframe = document.createElement('iframe');
      iframe.setAttribute('aria-hidden', 'true');
      iframe.style.position = 'fixed';
      iframe.style.right = '0';
      iframe.style.bottom = '0';
      iframe.style.width = '0';
      iframe.style.height = '0';
      iframe.style.border = '0';
      iframe.style.opacity = '0';
      iframe.style.pointerEvents = 'none';

      const cleanup = () => {
        setTimeout(() => {
          try {
            iframe.remove();
          } catch {
            // ignore
          }
        }, 1200);
      };

      iframe.onload = () => {
        try {
          const win = iframe.contentWindow;
          if (!win) {
            cleanup();
            reject(new Error(receipt.lang === 'bn' ? 'প্রিন্ট উইন্ডো তৈরি করা যায়নি।' : 'Could not prepare print frame.'));
            return;
          }
          win.focus();
          win.print();
          cleanup();
          resolve();
        } catch (err) {
          cleanup();
          reject(err);
        }
      };

      document.body.appendChild(iframe);
      iframe.srcdoc = buildThermalReceiptHtml(receipt, width);
    } catch (err) {
      reject(err);
    }
  });
}

function wrapText(ctx: CanvasRenderingContext2D, text: string, maxWidth: number): string[] {
  const words = String(text || '').split(/\s+/);
  const lines: string[] = [];
  let current = '';
  for (const word of words) {
    const candidate = current ? `${current} ${word}` : word;
    if (ctx.measureText(candidate).width <= maxWidth) {
      current = candidate;
    } else {
      if (current) lines.push(current);
      current = word;
    }
  }
  if (current) lines.push(current);
  return lines.length > 0 ? lines : [''];
}

/**
 * Renders the receipt onto a monochrome-friendly canvas so Bengali glyphs print accurately
 * on Bluetooth ESC/POS thermal printers via GS v 0 raster bitmap commands.
 */
function renderReceiptToCanvas(receipt: ThermalReceiptData, width: ThermalPaperWidth): HTMLCanvasElement {
  const canvasWidth = width === '80mm' ? 576 : 384;
  const padX = width === '80mm' ? 20 : 12;
  const innerW = canvasWidth - padX * 2;
  const fontFamily = '"Hind Siliguri", "Noto Sans Bengali", "DM Sans", Arial, sans-serif';
  const scale = width === '80mm' ? 1.15 : 1;

  const measureCanvas = document.createElement('canvas');
  measureCanvas.width = canvasWidth;
  measureCanvas.height = 100;
  const mctx = measureCanvas.getContext('2d')!;

  const drawOperations: Array<(ctx: CanvasRenderingContext2D) => void> = [];
  let y = 16;

  const pushCenter = (text: string, size: number, bold = false, extraGap = 4) => {
    if (!text) return;
    mctx.font = `${bold ? '700' : '400'} ${Math.round(size * scale)}px ${fontFamily}`;
    const lines = wrapText(mctx, text, innerW);
    const lh = Math.round(size * scale * 1.32);
    for (const line of lines) {
      const ly = y + lh;
      drawOperations.push((ctx) => {
        ctx.font = `${bold ? '700' : '400'} ${Math.round(size * scale)}px ${fontFamily}`;
        ctx.textAlign = 'center';
        ctx.fillText(line, canvasWidth / 2, ly);
      });
      y += lh;
    }
    y += extraGap;
  };

  const pushDivider = (solid = false) => {
    const ly = y + 8;
    drawOperations.push((ctx) => {
      ctx.save();
      ctx.strokeStyle = '#000';
      ctx.lineWidth = solid ? 2 : 1.5;
      if (!solid) ctx.setLineDash([6, 4]);
      ctx.beginPath();
      ctx.moveTo(padX, ly);
      ctx.lineTo(canvasWidth - padX, ly);
      ctx.stroke();
      ctx.restore();
    });
    y += 16;
  };

  const pushPair = (left: string, right: string, size: number, bold = false, extraGap = 4) => {
    const lh = Math.round(size * scale * 1.32);
    const ly = y + lh;
    drawOperations.push((ctx) => {
      ctx.font = `${bold ? '700' : '500'} ${Math.round(size * scale)}px ${fontFamily}`;
      ctx.textAlign = 'left';
      ctx.fillText(left, padX, ly, innerW * 0.6);
      ctx.textAlign = 'right';
      ctx.fillText(right, canvasWidth - padX, ly, innerW * 0.45);
    });
    y += lh + extraGap;
  };

  pushCenter(receipt.companyName, 26, true, 4);
  if (receipt.companyAddress) pushCenter(receipt.companyAddress, 15, false, 2);
  if (receipt.companyPhone) pushCenter(receipt.companyPhone, 15, false, 2);
  if (receipt.companyTaxId) pushCenter(receipt.companyTaxId, 14, false, 4);
  pushCenter(receipt.title, 20, true, 2);
  pushCenter(receipt.docNo, 18, true, 2);
  pushCenter(receipt.dateText, 14, false, 2);
  pushDivider(false);

  for (const m of receipt.meta) {
    pushPair(`${m.label}:`, m.value, 16, false, 3);
  }
  pushDivider(false);

  for (const it of receipt.items) {
    pushPair(it.name, it.amount || '', 17, true, 2);
    const subText = [it.qty, it.detail].filter(Boolean).join(' · ');
    if (subText) {
      mctx.font = `400 ${Math.round(14 * scale)}px ${fontFamily}`;
      const lines = wrapText(mctx, subText, innerW);
      const lh = Math.round(14 * scale * 1.3);
      for (const line of lines) {
        const ly = y + lh;
        drawOperations.push((ctx) => {
          ctx.font = `400 ${Math.round(14 * scale)}px ${fontFamily}`;
          ctx.textAlign = 'left';
          ctx.fillText(line, padX, ly);
        });
        y += lh;
      }
    }
    y += 6;
  }

  pushDivider(true);
  for (const t of receipt.totals) {
    pushPair(t.label, t.value, t.emphasize ? 19 : 16, Boolean(t.emphasize), t.emphasize ? 5 : 3);
  }
  pushDivider(false);
  if (receipt.qrText) pushCenter(`REF: ${receipt.qrText}`, 14, false, 4);
  if (receipt.footerNote) pushCenter(receipt.footerNote, 15, false, 12);

  y += 28; // bottom feed space

  const canvas = document.createElement('canvas');
  canvas.width = canvasWidth;
  canvas.height = Math.max(120, y);
  const ctx = canvas.getContext('2d')!;
  ctx.fillStyle = '#ffffff';
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  ctx.fillStyle = '#000000';
  ctx.textBaseline = 'alphabetic';

  for (const op of drawOperations) {
    op(ctx);
  }
  return canvas;
}

/**
 * Encodes a canvas into ESC/POS `GS v 0` monochrome raster bytes with init, feed, and cut.
 */
function canvasToEscPosRaster(canvas: HTMLCanvasElement): Uint8Array {
  const ctx = canvas.getContext('2d')!;
  const width = canvas.width;
  const height = canvas.height;
  const bytesPerRow = Math.ceil(width / 8);
  const imageData = ctx.getImageData(0, 0, width, height).data;

  const header = [
    0x1b, 0x40, // ESC @ — Initialize printer
    0x1d, 0x76, 0x30, 0x00, // GS v 0 0 — Normal raster bit image
    bytesPerRow & 0xff,
    (bytesPerRow >> 8) & 0xff,
    height & 0xff,
    (height >> 8) & 0xff,
  ];
  const footer = [
    0x1b, 0x64, 0x04, // ESC d 4 — Feed 4 lines
    0x1d, 0x56, 0x42, 0x00, // GS V B 0 — Partial cut (ignored if printer has no cutter)
  ];

  const out = new Uint8Array(header.length + bytesPerRow * height + footer.length);
  out.set(header, 0);

  let offset = header.length;
  for (let y = 0; y < height; y++) {
    for (let byteX = 0; byteX < bytesPerRow; byteX++) {
      let byte = 0;
      for (let bit = 0; bit < 8; bit++) {
        const x = byteX * 8 + bit;
        if (x < width) {
          const idx = (y * width + x) * 4;
          const lum = imageData[idx] * 0.299 + imageData[idx + 1] * 0.587 + imageData[idx + 2] * 0.114;
          if (lum < 175) {
            byte |= 1 << (7 - bit);
          }
        }
      }
      out[offset++] = byte;
    }
  }

  out.set(footer, offset);
  return out;
}

interface BluetoothCharacteristicLike {
  properties: { write?: boolean; writeWithoutResponse?: boolean };
  writeValue: (value: BufferSource) => Promise<void>;
  writeValueWithoutResponse?: (value: BufferSource) => Promise<void>;
}

interface BluetoothServiceLike {
  getCharacteristics: () => Promise<BluetoothCharacteristicLike[]>;
}

interface BluetoothDeviceLike {
  name?: string;
  gatt?: {
    connected?: boolean;
    connect: () => Promise<{
      getPrimaryServices: () => Promise<BluetoothServiceLike[]>;
    }>;
  };
}

const THERMAL_BT_SERVICES = [
  '000018f0-0000-1000-8000-00805f9b34fb',
  '0000ff00-0000-1000-8000-00805f9b34fb',
  '49535343-fe7d-4ae5-8fa9-9fafd205e455',
  'e7810a71-73ae-499d-8c15-faa9aef0c3f2',
  '0000fee7-0000-1000-8000-00805f9b34fb',
  '0000ae30-0000-1000-8000-00805f9b34fb',
];

export function isBluetoothPrintSupported(): boolean {
  if (typeof navigator === 'undefined') return false;
  return Boolean((navigator as Navigator & { bluetooth?: unknown }).bluetooth);
}

/**
 * Connects to a Bluetooth ESC/POS thermal printer via Web Bluetooth and sends
 * the rendered receipt as a monochrome raster bitmap so Bangla text prints cleanly.
 */
export async function printThermalViaBluetooth(
  receipt: ThermalReceiptData,
  width: ThermalPaperWidth
): Promise<string> {
  const isBn = receipt.lang === 'bn';
  const nav = navigator as Navigator & {
    bluetooth?: {
      requestDevice: (opts: {
        acceptAllDevices?: boolean;
        optionalServices?: string[];
      }) => Promise<BluetoothDeviceLike>;
    };
  };

  if (!nav.bluetooth) {
    throw new Error(
      isBn
        ? 'এই ব্রাউজারে Web Bluetooth সাপোর্ট করে না। Chrome/Edge ব্যবহার করুন অথবা "থার্মাল প্রিন্ট (POS)" বাটনে ক্লিক করুন।'
        : 'Web Bluetooth is not supported in this browser. Use Chrome/Edge or click "Thermal Print (POS)".'
    );
  }

  // Ensure Bengali web fonts are ready before drawing to canvas
  if (typeof document !== 'undefined' && 'fonts' in document) {
    try {
      await document.fonts.ready;
    } catch {
      // proceed with system fonts
    }
  }

  const device = await nav.bluetooth.requestDevice({
    acceptAllDevices: true,
    optionalServices: THERMAL_BT_SERVICES,
  });

  if (!device.gatt) {
    throw new Error(isBn ? 'প্রিন্টারের GATT সংযোগ পাওয়া যায়নি।' : 'Printer GATT interface unavailable.');
  }

  const server = await device.gatt.connect();
  const services = await server.getPrimaryServices();

  let writeChar: BluetoothCharacteristicLike | null = null;
  for (const svc of services) {
    try {
      const chars = await svc.getCharacteristics();
      for (const ch of chars) {
        if (ch.properties.write || ch.properties.writeWithoutResponse) {
          writeChar = ch;
          break;
        }
      }
      if (writeChar) break;
    } catch {
      // skip unreadable service
    }
  }

  if (!writeChar) {
    throw new Error(
      isBn
        ? 'এই Bluetooth ডিভাইসে প্রিন্টিং চ্যানেল পাওয়া যায়নি। অন্য প্রিন্টার নির্বাচন করুন অথবা "থার্মাল প্রিন্ট (POS)" ব্যবহার করুন।'
        : 'No writable print characteristic found on this Bluetooth device.'
    );
  }

  const canvas = renderReceiptToCanvas(receipt, width);
  const escPosBytes = canvasToEscPosRaster(canvas);

  // Send in small BLE-safe chunks to avoid packet truncation
  const chunkSize = 128;
  for (let i = 0; i < escPosBytes.length; i += chunkSize) {
    const chunk = escPosBytes.slice(i, i + chunkSize);
    if (writeChar.properties.writeWithoutResponse && writeChar.writeValueWithoutResponse) {
      await writeChar.writeValueWithoutResponse(chunk);
    } else {
      await writeChar.writeValue(chunk);
    }
  }

  return device.name || (isBn ? 'Bluetooth প্রিন্টার' : 'Bluetooth Printer');
}
